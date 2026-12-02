// Saisie d'une tique : rattachement à l'hôte et gorgement (2026-12-02).
//
// Avant : n'importe quel hôte accessible pouvait porter n'importe quelle tique,
// y compris un hôte capturé dans une autre région. Désormais l'hôte doit venir
// de la MÊME méthode que la tique — même règle que l'import des tiques.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ctx;

async function methode(code, typeMethodeId, numero) {
  const projet = await prisma.projet.create({ data: { code, nom: code } });
  const mission = await prisma.mission.create({
    data: { ordreMission: `OM-${code}`, projetId: projet.id, dateDebut: new Date('2026-09-01') },
  });
  const loc = await prisma.localite.create({ data: { missionId: mission.id, nom: `Loc ${code}` } });
  return prisma.methodeCollecte.create({
    data: {
      localiteId: loc.id, typeMethodeId, numero,
      datePose: new Date('2026-09-01'), dateReleve: new Date('2026-09-02'),
    },
  });
}

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  jeton = await connecter();

  const type = await prisma.typeMethodeCollecte.create({ data: { code: 'PRISE-HOTE', nom: 'Collecte sur hôte' } });
  const [mA, mB] = [await methode('MENABE', type.id, 1), await methode('VATOVAVY', type.id, 1)];

  // taxonomie_hotes n'est pas vidée entre les tests : on réutilise l'entrée.
  const zebu = await prisma.taxonomieHote.findFirst({ where: { nom: 'indicus-test' } })
    ?? await prisma.taxonomieHote.create({ data: { niveau: 'espece', nom: 'indicus-test' } });
  const hA = await prisma.hote.create({ data: { methodeId: mA.id, taxonomieHoteId: zebu.id, idTerrain: 'MR591' } });
  const hB = await prisma.hote.create({ data: { methodeId: mB.id, taxonomieHoteId: zebu.id, idTerrain: 'VT001' } });

  const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Ixodida', type: 'tique' } });
  const genre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Amblyomma', type: 'tique', parentId: ordre.id } });
  const sp = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'variegatum', type: 'tique', parentId: genre.id } });

  ctx = { mA, mB, hA, hB, sp };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const creer = (corps) => request(app).post('/api/v1/tiques')
  .set('Authorization', `Bearer ${jeton}`)
  .send({ methodeId: ctx.mA.id, taxonomieId: ctx.sp.id, ...corps });

describe('Tique : hôte de la même méthode', () => {
  it('accepte un hôte capturé lors de la même collecte', async () => {
    const r = await creer({ hoteId: ctx.hA.id });
    expect(r.status).toBe(201);
    expect(await prisma.tique.count({ where: { hoteId: ctx.hA.id } })).toBe(1);
  });

  it('refuse un hôte d\'une autre méthode', async () => {
    const r = await creer({ hoteId: ctx.hB.id });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/autre collecte/);
    expect(await prisma.tique.count()).toBe(0);
  });

  it('refuse un hôte inexistant', async () => {
    const r = await creer({ hoteId: 999999 });
    expect(r.status).toBe(404);
  });

  it('accepte une tique sans hôte (traînage au drap)', async () => {
    const r = await creer({ hoteId: null });
    expect(r.status).toBe(201);
  });

  it('applique la même règle en modification', async () => {
    const cree = await creer({});
    const id = (await prisma.tique.findFirst()).id;
    expect(cree.status).toBe(201);

    const refus = await request(app).put(`/api/v1/tiques/${id}`)
      .set('Authorization', `Bearer ${jeton}`).send({ hoteId: ctx.hB.id });
    expect(refus.status).toBe(400);

    const ok = await request(app).put(`/api/v1/tiques/${id}`)
      .set('Authorization', `Bearer ${jeton}`).send({ hoteId: ctx.hA.id });
    expect(ok.status).toBe(200);
    expect((await prisma.tique.findUnique({ where: { id } })).hoteId).toBe(ctx.hA.id);
  });
});

describe('Tique : gorgement', () => {
  it('enregistre « non renseigné » par défaut, pas « à jeun »', async () => {
    expect((await creer({})).status).toBe(201);
    expect((await prisma.tique.findFirst()).gorge).toBe('NC');
  });

  it('accepte « partiellement gorgée »', async () => {
    expect((await creer({ gorge: 'PG' })).status).toBe(201);
    expect((await prisma.tique.findFirst()).gorge).toBe('PG');
  });

  it('refuse « gravide », propre aux moustiques', async () => {
    expect((await creer({ gorge: 'Gr' })).status).toBe(400);
  });

  it('accepte un mâle adulte gorgé : c\'est un avertissement, pas une interdiction', async () => {
    expect((await creer({ stade: 'A', sexe: 'M', gorge: 'G' })).status).toBe(201);
  });
});

describe('Tique : rangement en boîte seulement', () => {
  const container = async (type) => {
    const loc = await prisma.localite.findUnique({ where: { id: ctx.mA.localiteId } });
    return prisma.container.create({
      data: { code: `${type}-T`, type, capacity: type === 'PLAQUE' ? 96 : 81, missionId: loc.missionId },
    });
  };

  it('refuse une plaque à puits', async () => {
    const plaque = await container('PLAQUE');
    const r = await creer({ containerId: plaque.id, position: 'A1' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/boîte de tubes/);
    expect(await prisma.tique.count()).toBe(0);
  });

  it('accepte une boîte de tubes', async () => {
    const boite = await container('BOITE');
    const r = await creer({ containerId: boite.id, position: '1-1' });
    expect(r.status).toBe(201);
  });

  it('refuse aussi de déplacer une tique vers une plaque', async () => {
    expect((await creer({})).status).toBe(201);
    const id = (await prisma.tique.findFirst()).id;
    const plaque = await container('PLAQUE');
    const r = await request(app).put(`/api/v1/tiques/${id}`)
      .set('Authorization', `Bearer ${jeton}`).send({ containerId: plaque.id, position: 'A1' });
    expect(r.status).toBe(400);
  });
});
