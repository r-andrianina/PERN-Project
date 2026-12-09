// Puces : rangement en boîte de tubes seulement, jamais en plaque à puits
// (2026-12-04, comme les tiques, phlébotomes et Culicoides).

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ctx;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  jeton = await connecter();

  const type    = await prisma.typeMethodeCollecte.findFirst({ where: { code: 'CDC' } });
  const projet  = await prisma.projet.create({ data: { code: 'PESTE', nom: 'PESTE' } });
  const mission = await prisma.mission.create({
    data: { ordreMission: 'OM-PESTE', projetId: projet.id, dateDebut: new Date('2026-11-01') },
  });
  const loc = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Mandoto' } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: loc.id, typeMethodeId: type.id, numero: 1, datePose: new Date('2026-11-01'), dateReleve: new Date('2026-11-02') },
  });

  const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Siphonaptera', type: 'puce' } });
  const genre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Xenopsylla', type: 'puce', parentId: ordre.id } });
  const espece = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'cheopis', type: 'puce', parentId: genre.id } });

  const container = (code, typeC) => prisma.container.create({
    data: { code, type: typeC, capacity: typeC === 'PLAQUE' ? 96 : 81, missionId: mission.id },
  });

  ctx = { methode, espece, container };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const auth  = (r) => r.set('Authorization', `Bearer ${jeton}`);
const creer = (corps) => auth(request(app).post('/api/v1/puces'))
  .send({ methodeId: ctx.methode.id, taxonomieId: ctx.espece.id, ...corps });

describe('Rangement des puces', () => {
  it('refuse une plaque à puits, à la saisie comme en déplacement', async () => {
    const plaque = await ctx.container('P-T', 'PLAQUE');
    const r = await creer({ containerId: plaque.id, position: 'A1' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/boîte de tubes/);
    expect(await prisma.puce.count()).toBe(0);

    expect((await creer({})).status).toBe(201);
    const id = (await prisma.puce.findFirst()).id;
    const d = await auth(request(app).put(`/api/v1/puces/${id}`)).send({ containerId: plaque.id, position: 'A1' });
    expect(d.status).toBe(400);
  });

  it('accepte une boîte de tubes', async () => {
    const boite = await ctx.container('B-T', 'BOITE');
    const r = await creer({ containerId: boite.id, position: '1-1' });
    expect(r.status).toBe(201);
  });
});
