// PUT /auth/users/:id/projets — affecter d'un coup les projets d'un compte
// depuis la page Utilisateurs (2026-12-17).
//
// Contexte : un visiteur créé par l'administration n'était membre d'aucun
// projet et voyait des zéros partout ; l'affectation ne se faisait que depuis
// la fiche de chaque projet, un par un.

const bcrypt = require('bcryptjs');
const {
  resetBase, seedReferentiel, connecter, MDP_TEST,
  prisma, app, request,
} = require('./helpers');

let jetonAdmin;
let visiteur;
let projets;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  jetonAdmin = await connecter();
  // Créés UN PAR UN : avec Promise.all, l'ordre des identifiants dépend de
  // l'ordre d'arrivée des requêtes (P-B a reçu l'id 3 en CI) et les
  // comparaisons de listes triées échouaient au hasard.
  projets = [];
  for (const code of ['P-A', 'P-B', 'P-C']) {
    projets.push(await prisma.projet.create({ data: { code, nom: code } }));
  }
  visiteur = await prisma.user.create({
    data: {
      nom: 'RAKOTO', prenom: 'Jean', email: 'jean@test.local',
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'lecteur', actif: true, specimensAutorises: ['moustique'],
    },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const affecter = (userId, projetIds, jeton = jetonAdmin) => request(app)
  .put(`/api/v1/auth/users/${userId}/projets`)
  .set('Authorization', `Bearer ${jeton}`)
  .send({ projetIds });
const membres = async (userId) => (await prisma.membreProjet.findMany({ where: { userId } }))
  .map((m) => m.projetId).sort((a, b) => a - b);

describe('Affectation des projets', () => {
  it('ajoute les projets cochés', async () => {
    const r = await affecter(visiteur.id, [projets[0].id, projets[1].id]);

    expect(r.status).toBe(200);
    expect(await membres(visiteur.id)).toEqual([projets[0].id, projets[1].id]);
    expect(r.body.user.projets.map((p) => p.code)).toEqual(['P-A', 'P-B']);
  });

  it('remplace la liste : retire ce qui n’est plus coché, garde le reste', async () => {
    await affecter(visiteur.id, [projets[0].id, projets[1].id]);
    const r = await affecter(visiteur.id, [projets[1].id, projets[2].id]);

    expect(r.body).toMatchObject({ ajouts: 1, retraits: 1 });
    expect(await membres(visiteur.id)).toEqual([projets[1].id, projets[2].id]);
  });

  it('une liste vide retire le compte de tous ses projets', async () => {
    await affecter(visiteur.id, [projets[0].id]);
    await affecter(visiteur.id, []);

    expect(await membres(visiteur.id)).toEqual([]);
  });

  it('ouvre réellement l’accès : le visiteur voit ensuite le projet', async () => {
    const jetonVisiteur = await connecter('jean@test.local');
    const avant = await request(app).get('/api/v1/projets').set('Authorization', `Bearer ${jetonVisiteur}`);
    expect(avant.body.projets).toHaveLength(0);

    await affecter(visiteur.id, [projets[0].id]);
    const apres = await request(app).get('/api/v1/projets').set('Authorization', `Bearer ${jetonVisiteur}`);

    expect(apres.body.projets.map((p) => p.code)).toEqual(['P-A']);
  });

  it('accepte un compte inactif (préparer l’accès avant d’activer)', async () => {
    await prisma.user.update({ where: { id: visiteur.id }, data: { actif: false } });
    const r = await affecter(visiteur.id, [projets[0].id]);

    expect(r.status).toBe(200);
  });

  it('trace la modification dans le journal d’audit', async () => {
    await affecter(visiteur.id, [projets[0].id]);
    const log = await prisma.auditLog.findFirst({ where: { entity: 'User', entityId: visiteur.id }, orderBy: { id: 'desc' } });

    expect(log.newValues).toEqual({ projetIds: [projets[0].id] });
  });

  it('la liste des utilisateurs montre les projets de chaque compte', async () => {
    await affecter(visiteur.id, [projets[2].id]);
    const r = await request(app).get('/api/v1/auth/users?page=1&limit=50').set('Authorization', `Bearer ${jetonAdmin}`);
    const jean = r.body.items.find((u) => u.id === visiteur.id);

    expect(jean.projets).toEqual([{ id: projets[2].id, code: 'P-C', nom: 'P-C' }]);
    expect(jean.projetsMembre).toBeUndefined();
  });
});

describe('Refus', () => {
  it('projet inexistant → 400, rien n’est modifié', async () => {
    await affecter(visiteur.id, [projets[0].id]);
    const r = await affecter(visiteur.id, [projets[1].id, 999999]);

    expect(r.status).toBe(400);
    expect(await membres(visiteur.id)).toEqual([projets[0].id]);
  });

  it('utilisateur inexistant → 404', async () => {
    const r = await affecter(999999, [projets[0].id]);

    expect(r.status).toBe(404);
  });

  it('corps invalide → 400', async () => {
    const r = await affecter(visiteur.id, ['abc']);

    expect(r.status).toBe(400);
  });

  it('réservé à l’administration : un visiteur ne peut pas s’affecter lui-même', async () => {
    const jetonVisiteur = await connecter('jean@test.local');
    const r = await affecter(visiteur.id, [projets[0].id], jetonVisiteur);

    expect(r.status).toBe(403);
    expect(await membres(visiteur.id)).toEqual([]);
  });
});
