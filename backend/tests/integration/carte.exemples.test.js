// Carte (audit 2026-12-09) : seuls les 3 derniers spécimens de chaque point
// sont lus ; les totaux restent exacts, et un point ne prend pas les exemples
// d'un autre.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let m1;
let m2;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  const geo = { localiteId: localite.id, typeMethodeId: ref.cdc.id, latitude: -18.9, longitude: 47.5 };
  m1 = await prisma.methodeCollecte.create({ data: geo });
  m2 = await prisma.methodeCollecte.create({ data: { ...geo, latitude: -19.1 } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

async function moustiques(methode, n, prefixe) {
  for (let i = 1; i <= n; i++) {
    await prisma.moustique.create({ data: {
      idTerrain: `${prefixe}${i}`, methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
      createdAt: new Date(Date.UTC(2026, 0, i)),
    } });
  }
}

it('total exact, 3 exemples (les plus récents) par point, sans mélange', async () => {
  await moustiques(m1, 5, 'A');
  await moustiques(m2, 2, 'B');

  const r = await request(app).get('/api/v1/carte/specimens').set('Authorization', `Bearer ${jeton}`);
  expect(r.status).toBe(200);
  const p1 = r.body.points.find((p) => p.methodeId === m1.id);
  const p2 = r.body.points.find((p) => p.methodeId === m2.id);

  expect(p1.specimens.moustique.total).toBe(5);
  expect(p1.specimens.moustique.items.map((x) => x.idTerrain)).toEqual(['A5', 'A4', 'A3']);
  expect(p2.specimens.moustique.total).toBe(2);
  expect(p2.specimens.moustique.items.map((x) => x.idTerrain)).toEqual(['B2', 'B1']);
  expect(p1.specimens.moustique.items[0].taxonomie).toBeTruthy();
});
