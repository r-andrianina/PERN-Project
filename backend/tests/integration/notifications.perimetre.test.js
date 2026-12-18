// Périmètre du centre de notifications (2026-12-17).
//
// Avant : GET /notifications renvoyait à tout compte connecté le journal
// d'audit complet — activité de tous les projets, changements de comptes,
// valeurs avant/après comprises. Cf. utils/activiteScope.js pour les règles.
//
// Chaque refus a sa CONTRE-ÉPREUVE (admin / gestionnaire) : un filtre qui
// viderait le flux de tout le monde passerait les assertions de refus sans
// rien prouver.

const bcrypt = require('bcryptjs');
const {
  resetBase, seedReferentiel, connecter, MDP_TEST,
  prisma, app, request,
} = require('./helpers');

let jetons;
let ids;

async function projetComplet(code, ref) {
  const projet = await prisma.projet.create({ data: { code, nom: code } });
  const mission = await prisma.mission.create({
    data: { ordreMission: `OM-${code}`, projetId: projet.id, dateDebut: new Date('2026-09-01') },
  });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: `Loc-${code}` } });
  const methode = await prisma.methodeCollecte.create({ data: { localiteId: localite.id, typeMethodeId: ref.cdc.id, numero: 1 } });
  const moustique = await prisma.moustique.create({
    data: { idTerrain: `${code}_1`, methodeId: methode.id, localiteId: localite.id, taxonomieId: ref.espece.id, nombre: 1 },
  });
  return { projet, mission, moustique };
}

async function compte(email, role, projetId) {
  const u = await prisma.user.create({
    data: {
      nom: 'Test', prenom: role, email, role, actif: true,
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      specimensAutorises: ['moustique'],
    },
  });
  if (projetId) await prisma.membreProjet.create({ data: { projetId, userId: u.id } });
  return u;
}

beforeEach(async () => {
  await resetBase();
  const ref = await seedReferentiel();
  const a = await projetComplet('PROJ-A', ref);
  const b = await projetComplet('PROJ-B', ref);

  await compte('operateur@test.local', 'technicien', a.projet.id);
  await compte('visiteur@test.local', 'lecteur', a.projet.id);
  await compte('gestion@test.local', 'chercheur', null);
  jetons = {
    admin:     await connecter(),
    operateur: await connecter('operateur@test.local'),
    visiteur:  await connecter('visiteur@test.local'),
    gestion:   await connecter('gestion@test.local'),
  };

  // Le journal est écrit APRÈS les connexions : on ne garde que ces lignes-là,
  // attribuées à un acteur absent (userId null), donc « autre » pour tous.
  await prisma.auditLog.deleteMany({});
  const log = (entity, entityId, extra = {}) => prisma.auditLog.create({
    data: { action: 'UPDATE', entity, entityId, userId: null, ...extra },
  });
  ids = {
    moustiqueA: (await log('Moustique', a.moustique.id, { newValues: { secret: 'valeur-A' } })).id,
    moustiqueB: (await log('Moustique', b.moustique.id)).id,
    missionA:   (await log('Mission', a.mission.id)).id,
    projetB:    (await log('Projet', b.projet.id)).id,
    user:       (await log('User', 1, { newValues: { role: 'admin', email: 'x@y.z' } })).id,
    membre:     (await log('MembreProjet', 1)).id,
    dico:       (await log('TypeMethodeCollecte', ref.cdc.id)).id,
    pool:       (await log('Pool', 1)).id,
    auth:       (await log('Auth', 1)).id,
  };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const lire = (jeton, query = '') => request(app).get(`/api/v1/notifications?limit=100${query}`).set('Authorization', `Bearer ${jeton}`);
const vus = (r) => r.body.items.map((i) => i.id).sort((x, y) => x - y);
const attendus = (...cles) => cles.map((c) => ids[c]).sort((x, y) => x - y);

describe('Visiteur', () => {
  it('n’a aucun flux d’activité, même sur son propre projet', async () => {
    const r = await lire(jetons.visiteur);

    expect(r.status).toBe(200);
    expect(r.body).toEqual({ items: [], total: 0, unreadCount: 0 });
  });
});

describe('Opérateur de saisie (cloisonné)', () => {
  it('ne voit que son projet et les dictionnaires communs', async () => {
    const r = await lire(jetons.operateur);

    expect(vus(r)).toEqual(attendus('moustiqueA', 'missionA', 'dico'));
    expect(r.body.unreadCount).toBe(3);
  });

  it('« tout marquer lu » ne touche que son périmètre', async () => {
    await request(app).patch('/api/v1/notifications/read-all').set('Authorization', `Bearer ${jetons.operateur}`);

    expect((await lire(jetons.operateur)).body.unreadCount).toBe(0);
    expect(await prisma.notificationRead.count()).toBe(3);
  });
});

describe('Gestionnaire de données (voit tous les projets)', () => {
  it('voit les deux projets, mais ni les comptes ni les connexions', async () => {
    const r = await lire(jetons.gestion);

    expect(vus(r)).toEqual(attendus('moustiqueA', 'moustiqueB', 'missionA', 'projetB', 'dico', 'pool'));
  });
});

describe('Administrateur', () => {
  it('CONTRE-ÉPREUVE : voit tout, comptes compris — sauf les connexions', async () => {
    const r = await lire(jetons.admin);

    expect(vus(r)).toEqual(attendus('moustiqueA', 'moustiqueB', 'missionA', 'projetB', 'user', 'membre', 'dico', 'pool'));
  });
});

describe('Contenu renvoyé', () => {
  it('ne contient plus les valeurs avant/après, même pour l’admin', async () => {
    const r = await lire(jetons.admin);
    const ligne = r.body.items.find((i) => i.id === ids.user);

    expect(ligne).toMatchObject({ entity: 'User', action: 'UPDATE' });
    expect(ligne).not.toHaveProperty('newValues');
    expect(ligne).not.toHaveProperty('oldValues');
    expect(JSON.stringify(r.body)).not.toContain('x@y.z');
  });
});
