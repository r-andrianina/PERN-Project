// backend/src/controllers/auth.controller.js

const bcrypt     = require('bcryptjs');
const prisma     = require('../config/prisma');
const AppError   = require('../utils/AppError');
const sseManager = require('../utils/sseManager');
const { logAudit, ACTIONS } = require('../utils/audit');
const { invalidateSpecimenCache, invalidateUserStatus } = require('../middlewares/auth.middleware');
const { ROLE_ORDER } = require('../config/rbac');
const crypto     = require('crypto');
const { creerLien } = require('./motDePasse.controller');
const { ouvrirSession, fermerSession } = require('../utils/sessionCookie');

const USER_SELECT = {
  id: true, nom: true, prenom: true, email: true,
  role: true, actif: true, createdAt: true,
  specimensAutorises: true,
  reinitDemandeeAt: true,
};

// La liste d'administration montre aussi les projets de chaque compte
// (2026-12-17) : un visiteur ou un opérateur sans projet ne voit rien, et
// rien ne le signalait. USER_SELECT reste court — il sert aussi à /me.
const USER_LIST_SELECT = {
  ...USER_SELECT,
  projetsMembre: {
    select:  { projet: { select: { id: true, code: true, nom: true } } },
    orderBy: { projet: { code: 'asc' } },
  },
};
const avecProjets = ({ projetsMembre, ...u }) => ({ ...u, projets: (projetsMembre || []).map((m) => m.projet) });

// Depuis le 2026-12-10, le jeton part dans un cookie HttpOnly
// (utils/sessionCookie.js) : les réponses ne renvoient plus que `expiresAt`.

// =============================================================
//  REGISTER
// =============================================================

const register = async (req, res) => {
  // req.body déjà validé + normalisé (trim/lowercase) par validate(schema.register)
  const { nom, prenom, email, password } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: 'Cet email est déjà utilisé' });

  const passwordHash = await bcrypt.hash(password, 10);
  const newUser = await prisma.user.create({
    data: { nom, prenom, email, passwordHash, role: 'lecteur', actif: false },
    select: USER_SELECT,
  });
  return res.status(201).json({
    message: 'Inscription réussie — votre compte est en attente de validation par un administrateur.',
    user: newUser,
  });
};

// =============================================================
//  LOGIN
// =============================================================

// Entité sous laquelle vivent les événements d'authentification. Elle est
// EXCLUE du centre de notifications (cf. notifications.controller.js) : une
// connexion n'est pas de l'activité à diffuser aux collègues, et sans cette
// exclusion le flux serait noyé sous une ligne par personne et par jour.
const ENTITE_AUTH = 'Auth';

// `audit_logs.entity_id` est NOT NULL. Une tentative sur un email inconnu ne
// désigne aucun utilisateur : on pose 0, qui ne peut correspondre à aucun id
// (la séquence PostgreSQL commence à 1).
const AUCUN_UTILISATEUR = 0;

// Hachage d'un mot de passe que personne ne connaît, au même coût (10) que
// les vrais : il sert à faire durer une connexion sur email inconnu autant
// qu'une connexion sur mauvais mot de passe. Calculé une fois au démarrage.
const HASH_FACTICE = bcrypt.hashSync(`aucun-compte-${Date.now()}`, 10);

/**
 * Journalise une tentative de connexion échouée.
 *
 * Le `motif` distingue en interne des cas que la RÉPONSE HTTP confond
 * volontairement : l'API renvoie le même « Email ou mot de passe incorrect »
 * pour un email inconnu et un mot de passe faux, afin de ne pas révéler
 * quels comptes existent. Le journal, lui, est réservé aux admins
 * (`/dictionnaire/audit-logs`) et peut faire la différence — c'est
 * précisément ce qui permet de distinguer un utilisateur qui se trompe de
 * mot de passe d'un balayage d'adresses.
 *
 * Le mot de passe soumis n'est JAMAIS journalisé, même haché.
 *
 * Volume borné par `loginLimiter` (5 tentatives / 15 min, les connexions
 * réussies ne consomment pas le quota) : un balayage ne peut pas gonfler
 * `audit_logs` indéfiniment.
 */
const logTentative = (req, userId, email, motif) =>
  logAudit({
    req,
    action:    ACTIONS.LOGIN_FAILED,
    entity:    ENTITE_AUTH,
    entityId:  userId ?? AUCUN_UTILISATEUR,
    userId,                       // absent de req.user : aucun token à ce stade
    newValues: { email, motif },
    notify:    false,             // sécurité, pas activité — cf. ENTITE_AUTH
  });

const login = async (req, res) => {
  // req.body déjà validé (email/password requis, email en minuscules) par Zod
  const { email, password } = req.body;

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    // Comparaison factice : sans elle, un email inconnu répondait sans le
    // calcul bcrypt (~70 ms) et la durée de réponse trahissait quels comptes
    // existent, malgré le message identique.
    await bcrypt.compare(password, HASH_FACTICE);
    await logTentative(req, null, email, 'EMAIL_INCONNU');
    return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
  }

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) {
    await logTentative(req, user.id, email, 'MOT_DE_PASSE_INVALIDE');
    return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
  }

  // Le compte en attente n'est signalé qu'APRÈS le bon mot de passe. Testé
  // avant (jusqu'au 2026-12-02), il révélait à n'importe qui, avec un mot de
  // passe au hasard, qu'un email était inscrit.
  if (!user.actif) {
    await logTentative(req, user.id, email, 'COMPTE_INACTIF');
    return res.status(403).json({ error: 'Votre compte est en attente de validation par un administrateur.' });
  }

  const expiresAt = ouvrirSession(req, res, user);

  // Connexion réussie. `logAudit` avale ses propres erreurs : l'audit ne doit
  // jamais empêcher un utilisateur légitime de se connecter.
  await logAudit({
    req,
    action:    ACTIONS.LOGIN,
    entity:    ENTITE_AUTH,
    entityId:  user.id,
    userId:    user.id,           // absent de req.user : aucun token à ce stade
    newValues: { email: user.email, role: user.role },
    notify:    false,             // sécurité, pas activité — cf. ENTITE_AUTH
  });

  return res.json({
    message: 'Connexion réussie',
    expiresAt,
    user: {
      id:                 user.id,
      nom:                user.nom,
      prenom:             user.prenom,
      email:              user.email,
      role:               user.role,
      specimensAutorises: user.specimensAutorises,
    },
  });
};

// =============================================================
//  ME
// =============================================================

const me = async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT });
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
  return res.json({ user });
};

// =============================================================
//  REFRESH — prolonger la session
//  Le client l'appelle quand l'utilisateur clique « Prolonger » peu avant
//  l'expiration des 8 h. verifyToken a déjà refusé un compte désactivé ou un
//  jeton antérieur au dernier changement de mot de passe ; le nouveau jeton
//  est signé depuis la base, donc avec le rôle et les accès à jour.
// =============================================================

const refresh = async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: USER_SELECT });
  if (!user || !user.actif) {
    return res.status(401).json({ error: 'Compte désactivé ou introuvable — veuillez vous reconnecter.' });
  }
  const { actif: _actif, createdAt: _createdAt, reinitDemandeeAt: _demande, ...profil } = user;
  return res.json({ expiresAt: ouvrirSession(req, res, user), user: profil });
};

// =============================================================
//  LOGOUT — efface le cookie de session
//  Sans authentification : une session déjà expirée doit pouvoir être
//  fermée, et effacer un cookie ne révèle ni ne modifie rien.
// =============================================================

const logout = (req, res) => {
  fermerSession(req, res);
  return res.json({ message: 'Déconnecté' });
};

// =============================================================
//  LIST USERS
// =============================================================

const TRI_UTILISATEURS = [{ actif: 'asc' }, { createdAt: 'desc' }];

/**
 * Liste des comptes — paginée À LA DEMANDE.
 *
 * Deux formes de réponse, et c'est délibéré (2026-09-16) : cette route sert
 * DEUX besoins opposés.
 *
 *   sans `page`  → forme historique { total, en_attente, actifs }.
 *     Cinq écrans l'utilisent pour remplir une liste déroulante (ajout d'agents
 *     à une mission, de membres à un projet) et ont besoin de TOUS les comptes
 *     actifs. Paginer par défaut les aurait cassés en silence : ils auraient
 *     affiché les 25 premiers sans que rien ne signale les autres.
 *
 *   avec `page`  → { items, total, page, pages, limit, compteurs, en_attente }.
 *     La page d'administration, qui filtre et pagine.
 *
 * `compteurs` porte sur TOUTE la base, indépendamment des filtres : ce sont les
 * cartes de statistiques en tête de page, elles doivent rester stables quand on
 * tape dans la recherche.
 *
 * `en_attente` reste une liste COMPLÈTE et non paginée, même en mode paginé :
 * c'est une file d'action qu'un admin doit vider, pas un catalogue à parcourir.
 * Elle est bornée par construction — un compte en attente ne le reste pas.
 */
const listUsers = async (req, res) => {
  const { page, limit, search, role, statut } = req.query;

  if (page === undefined) {
    const users = (await prisma.user.findMany({ select: USER_LIST_SELECT, orderBy: TRI_UTILISATEURS })).map(avecProjets);
    return res.json({
      total:      users.length,
      en_attente: users.filter(u => !u.actif),
      actifs:     users.filter(u => u.actif),
    });
  }

  // Une valeur absurde est traitée comme ABSENTE, pas ramenée à la borne la
  // plus proche : `limit=-5` ramené à 1 renverrait une page d'un seul compte,
  // ce qui ressemble à une perte de données. Le défaut est plus lisible.
  const pageBrut  = parseInt(page, 10);
  const limitBrut = parseInt(limit, 10);
  const p = Number.isInteger(pageBrut)  && pageBrut  > 0 ? pageBrut : 1;
  const l = Number.isInteger(limitBrut) && limitBrut > 0 ? Math.min(200, limitBrut) : 25;

  const where = {};
  if (statut === 'actifs')  where.actif = true;
  if (statut === 'attente') where.actif = false;
  // Un rôle inconnu est IGNORÉ plutôt que transmis à Prisma, qui lèverait sur
  // une valeur hors énumération — une faute de frappe dans l'URL ne doit pas
  // produire un 500.
  if (role && ROLE_ORDER.includes(role)) where.role = role;
  if (search && search.trim()) {
    const s = search.trim();
    where.OR = [
      { nom:    { contains: s, mode: 'insensitive' } },
      { prenom: { contains: s, mode: 'insensitive' } },
      { email:  { contains: s, mode: 'insensitive' } },
    ];
  }

  const [items, total, parRole, parStatut, enAttente] = await Promise.all([
    prisma.user.findMany({ where, select: USER_LIST_SELECT, orderBy: TRI_UTILISATEURS, skip: (p - 1) * l, take: l })
      .then((liste) => liste.map(avecProjets)),
    prisma.user.count({ where }),
    prisma.user.groupBy({ by: ['role'],  _count: { _all: true } }),
    prisma.user.groupBy({ by: ['actif'], _count: { _all: true } }),
    prisma.user.findMany({ where: { actif: false }, select: USER_LIST_SELECT, orderBy: { createdAt: 'desc' } })
      .then((liste) => liste.map(avecProjets)),
  ]);

  const nombreParRole = Object.fromEntries(parRole.map(r => [r.role, r._count._all]));
  const actifs        = parStatut.find(s => s.actif === true)?._count._all  ?? 0;
  const inactifs      = parStatut.find(s => s.actif === false)?._count._all ?? 0;

  return res.json({
    items,
    total,
    page:  p,
    limit: l,
    pages: Math.max(1, Math.ceil(total / l)),
    compteurs: {
      total:        actifs + inactifs,
      actifs,
      enAttente:    inactifs,
      admins:       nombreParRole.admin       ?? 0,
      superviseurs: nombreParRole.superviseur ?? 0,
      chercheurs:   nombreParRole.chercheur   ?? 0,
      techniciens:  nombreParRole.technicien  ?? 0,
      lecteurs:     nombreParRole.lecteur     ?? 0,
    },
    en_attente: enAttente,
  });
};

// =============================================================
//  CREATE USER (Admin)
// =============================================================

const createUser = async (req, res) => {
  // req.body validé + defaults appliqués (role, actif, specimensAutorises) par Zod
  const { nom, prenom, email, password, role, actif, specimensAutorises } = req.body;

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return res.status(409).json({ error: 'Cet email est déjà utilisé' });

  // Sans mot de passe (cas de l'écran d'administration depuis le 2026-12-02),
  // le compte reçoit un hachage aléatoire que personne ne connaît, et un lien
  // d'activation où la personne choisit le sien. L'admin n'invente plus de
  // mot de passe qu'il devrait transmettre en clair.
  // Un compte créé INACTIF ne reçoit pas de lien : un lien n'est utilisable
  // que sur un compte actif. L'admin le générera après l'avoir activé.
  const avecLien = !password && actif;
  const passwordHash = await bcrypt.hash(password || crypto.randomBytes(32).toString('hex'), 10);

  const { user, lien } = await prisma.$transaction(async (tx) => {
    const cree = await tx.user.create({
      data: { nom, prenom, email, passwordHash, role, actif, specimensAutorises },
      select: USER_SELECT,
    });
    const l = avecLien
      ? await creerLien(tx, { userId: cree.id, motif: 'activation', createdById: req.user.id })
      : null;
    return { user: cree, lien: l };
  });

  await logAudit({ req, action: ACTIONS.CREATE, entity: 'User', entityId: user.id, newValues: { nom: user.nom, prenom: user.prenom, email: user.email, role: user.role, lienActivation: avecLien } });
  return res.status(201).json({ message: 'Utilisateur créé avec succès', user, lien });
};

// =============================================================
//  UPDATE USER (Admin) — nom/prenom/email/role
// =============================================================

const updateUser = async (req, res) => {
  const id = parseInt(req.params.id);
  // req.body validé par Zod (champs optionnels normalisés, ≥1 champ garanti)
  const { nom, prenom, email, role } = req.body;

  const data = {};
  if (nom    !== undefined) data.nom    = nom;
  if (prenom !== undefined) data.prenom = prenom;
  if (email  !== undefined) data.email  = email;
  if (role   !== undefined) data.role   = role;

  // Un admin ne peut pas se rétrograder lui-même : évite le verrouillage
  // accidentel (dernier admin qui perd ses droits). Même esprit que les gardes
  // self de activateUser/deleteUser. req.user.role est le rôle rafraîchi (B2).
  if (id === req.user.id && data.role && data.role !== req.user.role) {
    return res.status(400).json({ error: 'Vous ne pouvez pas modifier votre propre rôle' });
  }

  if (data.email) {
    const conflict = await prisma.user.findFirst({ where: { email: data.email, NOT: { id } } });
    if (conflict) return res.status(409).json({ error: 'Email déjà utilisé par un autre compte' });
  }
  const before = await prisma.user.findUnique({ where: { id }, select: { nom: true, prenom: true, email: true, role: true } });
  const user = await prisma.user.update({ where: { id }, data, select: USER_SELECT });
  if (data.role) {
    invalidateUserStatus(id); // révocation immédiate du rôle en cache (B2)
    sseManager.sendToUser(id, 'account_updated', { role: user.role, message: 'Votre rôle a été mis à jour.' }); // F1
  }
  await logAudit({ req, action: ACTIONS.UPDATE, entity: 'User', entityId: id, oldValues: before, newValues: { nom: user.nom, prenom: user.prenom, email: user.email, role: user.role } });
  return res.json({ message: 'Utilisateur mis à jour', user });
};

// =============================================================
//  ACTIVATE USER — statut actif + rôle
// =============================================================

const activateUser = async (req, res) => {
  const id = parseInt(req.params.id);
  // req.body validé par Zod (actif ou role garanti). Reste la règle métier ci-dessous.
  const { actif, role } = req.body;

  if (id === req.user.id && actif === false)
    return res.status(400).json({ error: 'Vous ne pouvez pas désactiver votre propre compte' });

  // Même garde que updateUser (2026-09-16) : cette route accepte aussi un rôle,
  // et rien n'empêchait un admin de se rétrograder par ici. Ce n'est pas une
  // escalade — on ne peut que descendre — mais un VERROUILLAGE : le dernier
  // admin qui perd ses droits laisse l'institut sans administration, et la
  // récupération passe par un accès direct à la base.
  //
  // L'interface désactive déjà le sélecteur de rôle sur sa propre ligne, mais
  // c'était la SEULE protection : un invariant de ce genre n'appartient pas au
  // client.
  if (id === req.user.id && role && role !== req.user.role)
    return res.status(400).json({ error: 'Vous ne pouvez pas modifier votre propre rôle' });

  const data = {};
  if (typeof actif === 'boolean') data.actif = actif;
  if (role) data.role = role;

  const before = await prisma.user.findUnique({ where: { id }, select: { actif: true, role: true } });
  const user   = await prisma.user.update({ where: { id }, data, select: USER_SELECT });
  invalidateUserStatus(id); // révocation immédiate (actif/rôle) — B2
  if (data.role) // notifie le changement de rôle en temps réel (F1)
    sseManager.sendToUser(id, 'account_updated', { role: user.role, message: 'Votre rôle a été mis à jour.' });
  const action = typeof actif === 'boolean'
    ? (actif ? ACTIONS.ACTIVATE : ACTIONS.DEACTIVATE)
    : ACTIONS.UPDATE;
  await logAudit({ req, action, entity: 'User', entityId: id, oldValues: before, newValues: { nom: user.nom, prenom: user.prenom, actif: user.actif, role: user.role } });
  return res.json({ message: 'Utilisateur mis à jour avec succès', user });
};

// =============================================================
//  UPDATE SPECIMEN ACCESS
//  PATCH /api/v1/auth/users/:id/specimens
//  Body : { specimensAutorises: ['moustique', 'tique'] }
// =============================================================

const updateSpecimenAccess = async (req, res) => {
  const id = parseInt(req.params.id);
  // specimensAutorises validé par Zod (tableau d'enum de types valides)
  const { specimensAutorises } = req.body;

  const before = await prisma.user.findUnique({ where: { id }, select: { specimensAutorises: true } });
  const user = await prisma.user.update({
    where: { id },
    data:  { specimensAutorises },
    select: USER_SELECT,
  });

  // Invalide les deux caches immédiatement : celui de checkSpecimenAccess (B)
  // ET le cache statut qui alimente req.user.specimensAutorises (carte/dashboard
  // /recherche) — sinon le filtrage resterait périmé jusqu'à 30 s.
  invalidateSpecimenCache(id);
  invalidateUserStatus(id);

  // Notifie l'utilisateur en temps réel via SSE s'il est connecté (D)
  sseManager.sendToUser(id, 'permissions_changed', {
    specimensAutorises: user.specimensAutorises,
    message: 'Vos permissions d\'accès aux spécimens ont été mises à jour.',
  });

  await logAudit({ req, action: ACTIONS.UPDATE, entity: 'User', entityId: id, oldValues: before, newValues: { specimensAutorises: user.specimensAutorises } });

  return res.json({ message: 'Permissions spécimens mises à jour', user });
};

// =============================================================
//  PROJETS D'UN UTILISATEUR (2026-12-17)
// =============================================================
//
// Remplace d'un coup la liste des projets dont le compte est membre. Avant,
// l'affectation ne se faisait que depuis la fiche de chaque projet : créer un
// visiteur obligeait à faire le tour des projets, et un compte oublié ne
// voyait rien sans que personne le remarque.
//
// Un compte inactif peut être affecté (on prépare l'accès avant d'activer),
// contrairement à POST /projets/:id/membres. Pour les rôles qui voient tout
// (BYPASS_ROLES) l'appartenance n'a pas d'effet, mais elle reste enregistrée
// — elle redevient utile si le rôle change.
const updateProjets = async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const projetIds = [...new Set(req.body.projetIds)];

  const [user, existants] = await Promise.all([
    prisma.user.findUnique({ where: { id }, select: { id: true } }),
    prisma.projet.findMany({ where: { id: { in: projetIds } }, select: { id: true } }),
  ]);
  if (!user) throw AppError.notFound('Utilisateur introuvable');
  if (existants.length !== projetIds.length) {
    const connus = new Set(existants.map((p) => p.id));
    throw AppError.badRequest(`Projet(s) introuvable(s) : ${projetIds.filter((p) => !connus.has(p)).join(', ')}`);
  }

  const avant = (await prisma.membreProjet.findMany({ where: { userId: id }, select: { projetId: true } }))
    .map((m) => m.projetId);
  const ajouts    = projetIds.filter((p) => !avant.includes(p));
  const retraits  = avant.filter((p) => !projetIds.includes(p));

  await prisma.$transaction([
    prisma.membreProjet.deleteMany({ where: { userId: id, projetId: { in: retraits } } }),
    prisma.membreProjet.createMany({
      data: ajouts.map((projetId) => ({ projetId, userId: id, addedById: req.user.id })),
      skipDuplicates: true,
    }),
  ]);

  if (ajouts.length || retraits.length) {
    await logAudit({
      req, action: ACTIONS.UPDATE, entity: 'User', entityId: id,
      oldValues: { projetIds: [...avant].sort((a, b) => a - b) },
      newValues: { projetIds: [...projetIds].sort((a, b) => a - b) },
    });
  }

  const maj = await prisma.user.findUnique({ where: { id }, select: USER_LIST_SELECT });
  return res.json({ message: 'Projets mis à jour', user: avecProjets(maj), ajouts: ajouts.length, retraits: retraits.length });
};

// =============================================================
//  DELETE USER
// =============================================================

const deleteUser = async (req, res) => {
  const id = parseInt(req.params.id);
  if (id === req.user.id)
    return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte' });
  const before = await prisma.user.findUnique({ where: { id }, select: { nom: true, prenom: true, email: true, role: true } });
  if (!before) return res.status(404).json({ error: 'Utilisateur introuvable' });
  await prisma.user.delete({ where: { id } });
  invalidateUserStatus(id);     // coupe l'accès du compte supprimé (B2)
  invalidateSpecimenCache(id);
  await logAudit({ req, action: ACTIONS.DELETE, entity: 'User', entityId: id, oldValues: { nom: before.nom, prenom: before.prenom, email: before.email, role: before.role } });
  return res.json({ message: 'Utilisateur supprimé' });
};


// =============================================================
//  CHANGE PASSWORD (self-service) — utilisateur déjà authentifié
// =============================================================

const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

  const ok = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!ok) return res.status(401).json({ error: 'Mot de passe actuel incorrect' });

  const sameAsOld = await bcrypt.compare(newPassword, user.passwordHash);
  if (sameAsOld) return res.status(400).json({ error: 'Le nouveau mot de passe doit être différent de l\'ancien' });

  const passwordHash = await bcrypt.hash(newPassword, 10);
  const changedAt = new Date();
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: changedAt } });
  invalidateUserStatus(user.id); // coupe les AUTRES sessions du compte (autres navigateurs)

  // On ré-émet un token frais pour la session courante : son iat est postérieur
  // (ou égal à la seconde près) à passwordChangedAt, donc il n'est PAS révoqué —
  // l'utilisateur qui change son mot de passe reste connecté ici, seules ses
  // autres sessions sont coupées. Le cookie est remplacé par le nouveau jeton.
  const expiresAt = ouvrirSession(req, res, user);
  return res.json({ message: 'Mot de passe modifié avec succès', expiresAt });
};

// =============================================================
//  PRESENCE — utilisateurs ayant une connexion SSE active
// =============================================================

const getPresence = async (req, res) => {
  const onlineIds = sseManager.getOnlineUserIds();

  const users = onlineIds.length > 0
    ? await prisma.user.findMany({
        where:   { id: { in: onlineIds } },
        select:  USER_SELECT,
        orderBy: { prenom: 'asc' },
      })
    : [];

  return res.json({
    count: users.length,
    users: users.map(u => ({ ...u, tabCount: sseManager.getTabCount(u.id) })),
  });
};

// =============================================================
//  KICK — ferme les connexions SSE d'un utilisateur
// =============================================================

const kickUser = async (req, res) => {
  const id = parseInt(req.params.id);
  if (id === req.user.id)
    return res.status(400).json({ error: 'Vous ne pouvez pas fermer votre propre session' });

  const disconnected = sseManager.disconnectUser(id);
  // Notifie tous les clients restants que la présence a changé
  sseManager.broadcast(null, 'presence_update', {});

  return res.json({
    disconnected,
    message: disconnected ? 'Session SSE fermée' : 'Utilisateur non connecté',
  });
};

module.exports = {
  register, login, logout, me, refresh,
  listUsers, createUser, updateUser,
  activateUser, updateSpecimenAccess, updateProjets,
  deleteUser, changePassword,
  getPresence, kickUser,
};
