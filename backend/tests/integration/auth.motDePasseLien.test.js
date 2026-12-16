// Mot de passe par lien à usage unique (2026-12-02).
//
// Parcours verrouillés :
// · « mot de passe oublié » répond pareil pour un email connu ou inconnu, et
//   marque la demande pour les admins ;
// · un admin génère un lien ; seul le dernier lien fonctionne ;
// · le lien pose le mot de passe, ouvre la session, coupe les anciennes, et
//   ne sert qu'une fois ;
// · un compte créé sans mot de passe reçoit un lien d'activation.

const bcrypt = require('bcryptjs');
const { resetBase, seedReferentiel, connecter, jetonDuCookie, MDP_TEST, prisma, app, request } = require('./helpers');
const { empreinteDuCode } = require('../../src/controllers/motDePasse.controller');

const NOUVEAU_MDP = 'NouveauMdp2026';

let jetonAdmin;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  jetonAdmin = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const creerCompte = async (email, actif = true) =>
  prisma.user.create({
    data: {
      nom: 'Rabe', prenom: 'Lova', email,
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'technicien', actif,
    },
  });

const genererLien = (id, jeton = jetonAdmin) =>
  request(app).post(`/api/v1/auth/users/${id}/lien-mot-de-passe`).set('Authorization', `Bearer ${jeton}`);
const verifier = (code) => request(app).post('/api/v1/auth/lien-mot-de-passe/verifier').send({ code });
const utiliser = (code, password = NOUVEAU_MDP) =>
  request(app).post('/api/v1/auth/lien-mot-de-passe/utiliser').send({ code, password });
const demander = (email) => request(app).post('/api/v1/auth/mot-de-passe-oublie').send({ email });

// La demande est traitée APRÈS la réponse (pour ne rien révéler par la
// durée) : on attend que l'écriture en base soit visible.
const attendreDemande = async (id) => {
  for (let i = 0; i < 50; i += 1) {
    const u = await prisma.user.findUnique({ where: { id }, select: { reinitDemandeeAt: true } });
    if (u.reinitDemandeeAt) return u.reinitDemandeeAt;
    await new Promise((r) => setTimeout(r, 20));
  }
  return null;
};

// ---------------------------------------------------------------------------
describe('« Mot de passe oublié »', () => {
  it('même réponse pour un email connu et inconnu ; la demande est marquée', async () => {
    const compte = await creerCompte('lova@test.local');

    const connu   = await demander('lova@test.local');
    const inconnu = await demander('personne@test.local');
    expect(connu.status).toBe(200);
    expect(inconnu.status).toBe(200);
    expect(connu.body).toEqual(inconnu.body);

    expect(await attendreDemande(compte.id)).toBeTruthy();

    const liste = await request(app).get('/api/v1/auth/users/demandes-reinit')
      .set('Authorization', `Bearer ${jetonAdmin}`);
    expect(liste.status).toBe(200);
    expect(liste.body.items.map((u) => u.email)).toEqual(['lova@test.local']);
  });

  it('un compte en attente de validation ne crée pas de demande', async () => {
    const compte = await creerCompte('attente@test.local', false);
    expect((await demander('attente@test.local')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    const u = await prisma.user.findUnique({ where: { id: compte.id } });
    expect(u.reinitDemandeeAt).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('Lien de réinitialisation', () => {
  it('parcours complet : vérifier, choisir, connecté, anciennes sessions coupées', async () => {
    const compte = await creerCompte('lova@test.local');
    const ancienneSession = await connecter('lova@test.local');
    await prisma.user.update({ where: { id: compte.id }, data: { reinitDemandeeAt: new Date() } });

    const g = await genererLien(compte.id);
    expect(g.status).toBe(201);
    expect(g.body.motif).toBe('reinitialisation');
    // Seule l'empreinte est en base, jamais le code.
    const enBase = await prisma.lienMotDePasse.findFirst({ where: { userId: compte.id } });
    expect(enBase.empreinte).toBe(empreinteDuCode(g.body.code));
    expect(enBase.empreinte).not.toContain(g.body.code);
    // Générer le lien traite la demande.
    expect((await prisma.user.findUnique({ where: { id: compte.id } })).reinitDemandeeAt).toBeNull();

    const v = await verifier(g.body.code);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({ prenom: 'Lova', email: 'lova@test.local', motif: 'reinitialisation' });

    // L'ancienne session tombe dans la seconde suivante (iat en secondes).
    await new Promise((r) => setTimeout(r, 1100));
    const u = await utiliser(g.body.code);
    expect(u.status).toBe(200);
    expect(u.body.token).toBeUndefined();
    expect(jetonDuCookie(u)).toBeTruthy();
    expect(u.body.user.passwordHash).toBeUndefined();

    const moi = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${jetonDuCookie(u)}`);
    expect(moi.status).toBe(200);
    const ancienne = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${ancienneSession}`);
    expect(ancienne.status).toBe(401);

    // Le nouveau mot de passe fonctionne, l'ancien non.
    const ok = await request(app).post('/api/v1/auth/login').send({ email: 'lova@test.local', password: NOUVEAU_MDP });
    expect(ok.status).toBe(200);
    const ko = await request(app).post('/api/v1/auth/login').send({ email: 'lova@test.local', password: MDP_TEST });
    expect(ko.status).toBe(401);
  });

  // logAudit avale ses erreurs : une action absente de l'énumération Prisma
  // disparaîtrait du journal en silence (constaté pendant le développement).
  it('demande, génération et utilisation sont journalisées', async () => {
    const compte = await creerCompte('lova@test.local');
    await demander('lova@test.local');
    await attendreDemande(compte.id);
    const { code } = (await genererLien(compte.id)).body;
    await utiliser(code);

    const actions = (await prisma.auditLog.findMany({
      where:   { entity: 'Auth', entityId: compte.id },
      orderBy: { id: 'asc' },
      select:  { action: true },
    })).map((a) => a.action);
    expect(actions).toEqual(['PASSWORD_RESET_REQUESTED', 'PASSWORD_LINK_CREATED', 'PASSWORD_SET_BY_LINK']);
  });

  it('un lien ne sert qu\'une fois', async () => {
    const compte = await creerCompte('lova@test.local');
    const { body } = await genererLien(compte.id);
    expect((await utiliser(body.code)).status).toBe(200);
    expect((await utiliser(body.code, 'AutreMdp2026x')).status).toBe(410);
    expect((await verifier(body.code)).status).toBe(410);
  });

  it('seul le dernier lien généré fonctionne', async () => {
    const compte = await creerCompte('lova@test.local');
    const premier = (await genererLien(compte.id)).body.code;
    const second  = (await genererLien(compte.id)).body.code;
    expect((await verifier(premier)).status).toBe(410);
    expect((await verifier(second)).status).toBe(200);
  });

  it('refuse un lien expiré, un code inconnu, et un compte désactivé', async () => {
    const compte = await creerCompte('lova@test.local');
    const { code } = (await genererLien(compte.id)).body;

    await prisma.lienMotDePasse.updateMany({ where: { userId: compte.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await verifier(code)).status).toBe(410);
    expect((await utiliser(code)).status).toBe(410);

    expect((await verifier('x'.repeat(43))).status).toBe(410);

    const code2 = (await genererLien(compte.id)).body.code;
    await prisma.user.update({ where: { id: compte.id }, data: { actif: false } });
    expect((await utiliser(code2)).status).toBe(410);
  });

  it('applique la politique de mot de passe', async () => {
    const compte = await creerCompte('lova@test.local');
    const { code } = (await genererLien(compte.id)).body;
    expect((await utiliser(code, 'court1')).status).toBe(400);
    // Le lien n'a pas été consommé par l'essai refusé.
    expect((await verifier(code)).status).toBe(200);
  });

  it('réservé aux admins', async () => {
    const compte = await creerCompte('lova@test.local');
    const jetonTech = await connecter('lova@test.local');
    expect((await genererLien(compte.id, jetonTech)).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
describe('Création de compte avec lien d\'activation', () => {
  it('sans mot de passe : lien d\'activation, puis la personne choisit le sien', async () => {
    const r = await request(app).post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${jetonAdmin}`)
      .send({ nom: 'Rakoto', prenom: 'Fara', email: 'fara@test.local', role: 'technicien' });

    expect(r.status).toBe(201);
    expect(r.body.lien).toMatchObject({ motif: 'activation' });
    const joursValidite = (new Date(r.body.lien.expiresAt) - Date.now()) / 86_400_000;
    expect(joursValidite).toBeGreaterThan(6.9);

    expect((await utiliser(r.body.lien.code)).status).toBe(200);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'fara@test.local', password: NOUVEAU_MDP });
    expect(login.status).toBe(200);
  });

  it('compte créé inactif : pas de lien (il serait inutilisable)', async () => {
    const r = await request(app).post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${jetonAdmin}`)
      .send({ nom: 'Rakoto', prenom: 'Fara', email: 'fara3@test.local', role: 'lecteur', actif: false });
    expect(r.status).toBe(201);
    expect(r.body.lien).toBeNull();
  });

  it('avec mot de passe : comportement inchangé, pas de lien', async () => {
    const r = await request(app).post('/api/v1/auth/users')
      .set('Authorization', `Bearer ${jetonAdmin}`)
      .send({ nom: 'Rakoto', prenom: 'Fara', email: 'fara2@test.local', password: 'MotDePasse2026', role: 'lecteur' });
    expect(r.status).toBe(201);
    expect(r.body.lien).toBeNull();
  });
});
