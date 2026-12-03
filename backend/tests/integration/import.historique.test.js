// Historique des imports (page d'import), reconstitué depuis l'audit.

const bcrypt = require('bcryptjs');
const {
  MDP_TEST, resetBase, seedReferentiel, connecter, fabriquerXlsx, importer,
  prisma, app, request,
} = require('./helpers');

let token;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  token = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const historique = (jeton) => request(app)
  .get('/api/v1/import/historique')
  .set('Authorization', `Bearer ${jeton}`);

async function connecterTechnicien() {
  await prisma.user.create({
    data: {
      nom: 'Test', prenom: 'Tech', email: 'tech@test.local',
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'technicien', actif: true, specimensAutorises: ['moustique'],
    },
  });
  return connecter('tech@test.local');
}

it('regroupe en UN import les entrées de ses différentes missions', async () => {
  // Une ligne refusée (mission vide) + deux missions touchées.
  const r = await importer(token, await fabriquerXlsx([
    { series: 'ZZZ_1', mission: 'OM-A' },
    { series: 'ZZZ_2', mission: 'OM-B', w3w: 'YYY' },
    { series: 'ZZZ_3', mission: '' },
  ]), 'campagne.xlsx');
  expect(r.body.imported).toBe(2);

  const h = await historique(token);
  expect(h.status).toBe(200);
  expect(h.body.items).toHaveLength(1);
  const [imp] = h.body.items;
  expect(imp).toEqual(expect.objectContaining({
    fichier: 'campagne.xlsx', auteur: 'Admin Test',
    importes: 2, ignorees: 1, lignesFichier: 3, force: false,
  }));
  expect(imp.missions.map((m) => m.ordreMission).sort()).toEqual(['OM-A', 'OM-B']);
});

it('range les imports du plus récent au plus ancien', async () => {
  await importer(token, await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-A' }]), 'premier.xlsx');
  await importer(token, await fabriquerXlsx([{ series: 'ZZZ_2', mission: 'OM-A' }]), 'second.xlsx');

  const h = await historique(token);
  expect(h.body.items.map((i) => i.fichier)).toEqual(['second.xlsx', 'premier.xlsx']);
});

it('un technicien ne voit que ses propres imports', async () => {
  await importer(token, await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-A' }]), 'admin.xlsx');
  const tech = await connecterTechnicien();
  // Entrée écrite directement : un technicien ne peut pas créer le projet du
  // fichier de test (réservé aux superviseurs), son import serait refusé en
  // entier — et un import sans rien de créé n'est pas tracé.
  const moi = await prisma.user.findUnique({ where: { email: 'tech@test.local' } });
  const mission = await prisma.mission.findFirst();
  await prisma.auditLog.create({
    data: {
      userId: moi.id, action: 'CREATE', entity: 'ImportMoustiques', entityId: mission.id,
      newValues: { fichier: 'tech.xlsx', empreinte: 'e-tech', importes: 1, ordreMission: 'OM-A' },
    },
  });

  const vuTech = await historique(tech);
  expect(vuTech.body.tous).toBe(false);
  expect(vuTech.body.items.map((i) => i.fichier)).toEqual(['tech.xlsx']);

  const vuAdmin = await historique(token);
  expect(vuAdmin.body.tous).toBe(true);
  expect(vuAdmin.body.items.map((i) => i.fichier).sort()).toEqual(['admin.xlsx', 'tech.xlsx']);
});
