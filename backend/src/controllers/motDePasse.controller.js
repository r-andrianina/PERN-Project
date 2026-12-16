// backend/src/controllers/motDePasse.controller.js
//
// Mot de passe par lien à usage unique (2026-12-02).
//
// Avant : « mot de passe oublié » disait seulement « contactez un admin », et
// l'admin TAPAIT un nouveau mot de passe qu'il transmettait en clair (oral,
// messagerie). Il le connaissait, il pouvait rester dans une conversation, et
// l'utilisateur le gardait. L'application n'envoie pas d'email (aucun SMTP).
//
// Désormais :
//   1. l'utilisateur fait une demande depuis la page de connexion ;
//   2. un admin génère un lien à usage unique et le transmet ;
//   3. l'utilisateur choisit lui-même son mot de passe en ouvrant le lien.
// Le même mécanisme active un compte créé par un admin (motif 'activation').
//
// Le code du lien (256 bits aléatoires) n'est jamais stocké : seule son
// empreinte SHA-256 l'est. Le lien porte le code dans le fragment d'URL
// (`/mot-de-passe#code`), que le navigateur n'envoie jamais au serveur web —
// il n'apparaît donc pas dans les journaux de nginx.

const crypto     = require('crypto');
const bcrypt     = require('bcryptjs');
const prisma     = require('../config/prisma');
const sseManager = require('../utils/sseManager');
const AppError   = require('../utils/AppError');
const { logAudit, ACTIONS } = require('../utils/audit');
const { invalidateUserStatus } = require('../middlewares/auth.middleware');
const { ouvrirSession } = require('../utils/sessionCookie');

const MOTIFS = {
  reinitialisation: { dureeMs: 24 * 60 * 60 * 1000 },
  // Une personne nouvellement inscrite n'ouvre pas forcément le lien le jour
  // même : une semaine.
  activation:       { dureeMs: 7 * 24 * 60 * 60 * 1000 },
};

// Une deuxième demande dans l'heure ne renotifie pas les admins : un
// utilisateur qui clique trois fois ne doit pas produire trois alertes.
const DELAI_RENOTIFICATION_MS = 60 * 60 * 1000;

const LIEN_INVALIDE = 'Ce lien n\'est plus valable : il a déjà servi, a expiré ou a été remplacé. Demandez-en un nouveau à un administrateur.';

const empreinteDuCode = (code) => crypto.createHash('sha256').update(String(code)).digest('hex');

/**
 * Crée un lien pour `userId` et rend le code en clair (une seule fois : il
 * n'est pas récupérable ensuite). Les liens encore valides du même compte
 * sont révoqués — seul le dernier lien transmis fonctionne.
 * `client` permet de l'appeler dans une transaction (création de compte).
 */
async function creerLien(client, { userId, motif, createdById }) {
  const code = crypto.randomBytes(32).toString('base64url');
  const maintenant = new Date();
  const expiresAt  = new Date(maintenant.getTime() + MOTIFS[motif].dureeMs);

  await client.lienMotDePasse.updateMany({
    where: { userId, usedAt: null },
    data:  { usedAt: maintenant },
  });
  await client.lienMotDePasse.create({
    data: { userId, motif, empreinte: empreinteDuCode(code), expiresAt, createdById },
  });
  await client.user.update({ where: { id: userId }, data: { reinitDemandeeAt: null } });

  return { code, motif, expiresAt };
}

/** Lien utilisable : non utilisé, non expiré, compte actif. Sinon null. */
async function lienValide(code) {
  if (typeof code !== 'string' || code.length < 20) return null;
  const lien = await prisma.lienMotDePasse.findUnique({
    where:   { empreinte: empreinteDuCode(code) },
    include: { user: { select: { id: true, prenom: true, nom: true, email: true, actif: true } } },
  });
  if (!lien || lien.usedAt || lien.expiresAt <= new Date() || !lien.user.actif) return null;
  return lien;
}

// =============================================================
//  1. DEMANDE « MOT DE PASSE OUBLIÉ » (publique)
// =============================================================

/**
 * Répond TOUJOURS la même chose, tout de suite, que l'email existe ou non —
 * puis traite la demande après la réponse. Ni le message ni la durée de
 * réponse ne révèlent donc quels comptes existent.
 */
const demander = async (req, res) => {
  const { email } = req.body;
  res.json({ message: 'Demande enregistrée. Si ce compte existe, un administrateur vous transmettra un lien pour choisir un nouveau mot de passe.' });

  try {
    const user = await prisma.user.findUnique({
      where:  { email },
      select: { id: true, actif: true, reinitDemandeeAt: true },
    });
    // Un compte en attente de validation ne peut pas se connecter de toute
    // façon : sa demande n'a rien à déclencher.
    if (!user || !user.actif) return;

    const recente = user.reinitDemandeeAt &&
      Date.now() - user.reinitDemandeeAt.getTime() < DELAI_RENOTIFICATION_MS;
    if (recente) return;

    await prisma.user.update({ where: { id: user.id }, data: { reinitDemandeeAt: new Date() } });
    await logAudit({
      req,
      action:    ACTIONS.PASSWORD_RESET_REQUESTED,
      entity:    'Auth',
      entityId:  user.id,
      userId:    user.id,
      newValues: { email },
      notify:    false,
    });

    // Prévenir les admins connectés : pas via le flux d'activité, qui est
    // diffusé à TOUS les utilisateurs.
    const admins = await prisma.user.findMany({ where: { role: 'admin', actif: true }, select: { id: true } });
    for (const { id } of admins) sseManager.sendToUser(id, 'reinit_demandee', {});
  } catch (err) {
    // La réponse est déjà partie : on ne peut que journaliser.
    console.error('[mot-de-passe] demande non enregistrée :', err.message);
  }
};

// =============================================================
//  2. GÉNÉRATION D'UN LIEN (admin)
// =============================================================

const genererLien = async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const user = await prisma.user.findUnique({
    where:  { id },
    select: { id: true, nom: true, prenom: true, email: true, actif: true },
  });
  if (!user) throw AppError.notFound('Utilisateur introuvable');
  if (!user.actif) {
    throw AppError.badRequest('Ce compte est désactivé : activez-le avant de générer un lien.');
  }

  const lien = await prisma.$transaction((tx) =>
    creerLien(tx, { userId: id, motif: 'reinitialisation', createdById: req.user.id }));

  await logAudit({
    req,
    action:    ACTIONS.PASSWORD_LINK_CREATED,
    entity:    'Auth',
    entityId:  id,
    newValues: { pour: user.email, motif: lien.motif, expiresAt: lien.expiresAt },
    notify:    false,
  });

  return res.status(201).json(lien);
};

/** Comptes ayant une demande en attente — pastille du menu admin. */
const listerDemandes = async (req, res) => {
  const items = await prisma.user.findMany({
    where:   { reinitDemandeeAt: { not: null } },
    select:  { id: true, nom: true, prenom: true, email: true, reinitDemandeeAt: true },
    orderBy: { reinitDemandeeAt: 'asc' },
  });
  return res.json({ items, total: items.length });
};

// =============================================================
//  3. UTILISATION DU LIEN (publique)
// =============================================================

/** Avant d'afficher le formulaire : le lien est-il encore bon, et pour qui ? */
const verifierLien = async (req, res) => {
  const lien = await lienValide(req.body.code);
  if (!lien) return res.status(410).json({ error: LIEN_INVALIDE });
  return res.json({
    prenom:    lien.user.prenom,
    email:     lien.user.email,
    motif:     lien.motif,
    expiresAt: lien.expiresAt,
  });
};

/**
 * Pose le mot de passe choisi et ouvre la session, exactement comme une
 * connexion normale (même jeton, même cookie — utils/sessionCookie.js).
 */
const utiliserLien = async (req, res) => {
  const { code, password } = req.body;
  const empreinte = empreinteDuCode(code);
  const maintenant = new Date();
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.$transaction(async (tx) => {
    // Consommation atomique : deux onglets qui valident en même temps ne
    // peuvent pas utiliser le même lien deux fois.
    const { count } = await tx.lienMotDePasse.updateMany({
      where: { empreinte, usedAt: null, expiresAt: { gt: maintenant } },
      data:  { usedAt: maintenant },
    });
    if (count !== 1) throw new AppError(LIEN_INVALIDE, 410);

    const { userId } = await tx.lienMotDePasse.findUnique({ where: { empreinte }, select: { userId: true } });
    const compte = await tx.user.findUnique({ where: { id: userId } });
    if (!compte?.actif) throw new AppError(LIEN_INVALIDE, 410);

    // Le lien vient de servir : les autres liens du compte tombent aussi.
    await tx.lienMotDePasse.updateMany({ where: { userId, usedAt: null }, data: { usedAt: maintenant } });
    return tx.user.update({
      where: { id: userId },
      // passwordChangedAt coupe les sessions ouvertes avec l'ancien mot de
      // passe (cf. enforceAccountActive).
      data:  { passwordHash, passwordChangedAt: maintenant, reinitDemandeeAt: null },
    });
  });

  invalidateUserStatus(user.id);
  await logAudit({
    req,
    action:    ACTIONS.PASSWORD_SET_BY_LINK,
    entity:    'Auth',
    entityId:  user.id,
    userId:    user.id,
    newValues: { email: user.email },
    notify:    false,
  });

  return res.json({
    message: 'Mot de passe enregistré',
    expiresAt: ouvrirSession(req, res, user),
    user: {
      id: user.id, nom: user.nom, prenom: user.prenom, email: user.email,
      role: user.role, specimensAutorises: user.specimensAutorises,
    },
  });
};

module.exports = {
  demander, genererLien, listerDemandes, verifierLien, utiliserLien,
  creerLien, empreinteDuCode, MOTIFS,
};
