// Première identification des spécimens importés et antérieurs (2026-12-10).
//
// Verrouille :
// · l'import principal écrit une détermination « import » par spécimen, avec
//   le libellé du taxon et l'auteur de l'import ;
// · l'historique d'une ligne « reprise » (migration, libellé non figé) affiche
//   le libellé recalculé depuis le taxon.

const { resetBase, seedReferentiel, connecter, fabriquerXlsx, importer, prisma, app, request } = require('./helpers');

let jeton;
let ref;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

it('l\'import principal écrit la première identification de chaque moustique', async () => {
  const r = await importer(jeton, await fabriquerXlsx([{ series: 'ZZZ_1' }, { series: 'ZZZ_2' }]));
  expect(r.status).toBe(200);

  const moustiques = await prisma.moustique.findMany({ orderBy: { id: 'asc' } });
  expect(moustiques).toHaveLength(2);
  const dets = await prisma.determinationSpecimen.findMany({ where: { specimenType: 'moustique' }, orderBy: { specimenId: 'asc' } });
  expect(dets.map((d) => d.specimenId)).toEqual(moustiques.map((m) => m.id));
  for (const d of dets) {
    expect(d).toMatchObject({ origine: 'import', methode: 'non_precisee', taxonomieId: ref.espece.id, saisiParId: ref.admin.id });
    expect(d.taxonLibelle).toMatch(/Anopheles gambiae/);
  }

  // Et l'historique la renvoie.
  const h = await request(app).get(`/api/v1/moustiques/${moustiques[0].id}/determinations`).set('Authorization', `Bearer ${jeton}`);
  expect(h.status).toBe(200);
  expect(h.body.determinations).toHaveLength(1);
  expect(h.body.determinations[0].origine).toBe('import');
});

it('une ligne « reprise » sans libellé affiche celui du taxon', async () => {
  await importer(jeton, await fabriquerXlsx([{ series: 'ZZZ_1' }]));
  const m = await prisma.moustique.findFirst();
  await prisma.determinationSpecimen.deleteMany();
  await prisma.determinationSpecimen.create({ data: {
    specimenType: 'moustique', specimenId: m.id, taxonomieId: ref.espece.id, origine: 'reprise',
  } });

  const h = await request(app).get(`/api/v1/moustiques/${m.id}/determinations`).set('Authorization', `Bearer ${jeton}`);
  expect(h.body.determinations[0]).toMatchObject({ origine: 'reprise' });
  expect(h.body.determinations[0].taxonLibelle).toMatch(/Anopheles gambiae/);
  expect(h.body.determinations[0].taxonomie).toBeUndefined();
});
