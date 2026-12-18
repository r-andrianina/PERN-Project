// Recherche des listes de spécimens (2026-12-18, utils/rechercheListe.js).
//
// Avant : la saisie entière était comparée au nom du taxon et à celui de son
// parent direct. Le référentiel de test reproduit le cas réel qui échouait :
// Anopheles › Cellia › gambiae — « Anopheles » (le grand-parent) et
// « Anopheles gambiae » (deux niveaux) ne trouvaient rien.

const {
  resetBase, seedReferentiel, connecter,
  prisma, app, request,
} = require('./helpers');

let jeton;

beforeEach(async () => {
  await resetBase();
  const ref = await seedReferentiel();
  jeton = await connecter();

  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'P1' } });
  const mission = await prisma.mission.create({
    data: { ordreMission: '2026_0035', projetId: projet.id, dateDebut: new Date('2026-09-01') },
  });
  const autreMission = await prisma.mission.create({
    data: { ordreMission: '2026_0099', projetId: projet.id, dateDebut: new Date('2026-10-01') },
  });
  const maro = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Marofandilia', code: 'KRD' } });
  const ambo = await prisma.localite.create({ data: { missionId: autreMission.id, nom: 'Ambohimanga', code: 'AMB' } });
  const m1 = await prisma.methodeCollecte.create({ data: { localiteId: maro.id, typeMethodeId: ref.cdc.id, numero: 1 } });
  const m2 = await prisma.methodeCollecte.create({ data: { localiteId: ambo.id, typeMethodeId: ref.cdc.id, numero: 1 } });

  const culex = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Culex', parentId: ref.genre.parentId } });
  const quinque = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'quinquefasciatus', parentId: culex.id } });

  const moustique = (idTerrain, methode, localite, taxonomieId, notes = null) => prisma.moustique.create({
    data: { idTerrain, methodeId: methode.id, localiteId: localite.id, taxonomieId, nombre: 1, notes },
  });
  await moustique('KRD_1', m1, maro, ref.espece.id);
  await moustique('KRD_2', m1, maro, quinque.id, 'gorgé, piégé près du parc');
  await moustique('AMB_1', m2, ambo, ref.espece.id);
  await moustique('AMB_2', m2, ambo, ref.genre.id);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const chercher = async (q) => {
  const r = await request(app)
    .get(`/api/v1/moustiques?search=${encodeURIComponent(q)}&limit=50`)
    .set('Authorization', `Bearer ${jeton}`);
  expect(r.status).toBe(200);
  return r.body.moustiques.map((m) => m.idTerrain).sort();
};

describe('Taxon et lignée', () => {
  it('le genre trouve aussi les espèces rangées sous un sous-genre', async () => {
    expect(await chercher('Anopheles')).toEqual(['AMB_1', 'AMB_2', 'KRD_1']);
  });

  it('genre + espèce, en toutes lettres ou abrégé', async () => {
    expect(await chercher('Anopheles gambiae')).toEqual(['AMB_1', 'KRD_1']);
    expect(await chercher('An. gambiae')).toEqual(['AMB_1', 'KRD_1']);
  });

  it('un mot court ne cherche qu’en début de nom de taxon', async () => {
    // « at » est DANS quinquefasciatus mais n'en est pas le début.
    expect(await chercher('at')).toEqual([]);
    expect(await chercher('Cx')).toEqual([]);
    expect(await chercher('qu')).toEqual(['KRD_2']);
  });

  it('le sous-genre et la famille sont cherchables', async () => {
    expect(await chercher('Cellia')).toEqual(['AMB_1', 'KRD_1']);
    expect(await chercher('Culicidae')).toEqual(['AMB_1', 'AMB_2', 'KRD_1', 'KRD_2']);
  });
});

describe('Lieu, mission, fiche', () => {
  it('par localité, code de localité ou ordre de mission', async () => {
    expect(await chercher('Marofandilia')).toEqual(['KRD_1', 'KRD_2']);
    expect(await chercher('Ambohi')).toEqual(['AMB_1', 'AMB_2']);
    expect(await chercher('KRD')).toEqual(['KRD_1', 'KRD_2']);
    expect(await chercher('2026_0099')).toEqual(['AMB_1', 'AMB_2']);
  });

  it('chaque mot doit correspondre : espèce + localité', async () => {
    expect(await chercher('gambiae Marofandilia')).toEqual(['KRD_1']);
    expect(await chercher('quinquefasciatus Ambohimanga')).toEqual([]);
  });

  it('ID terrain et notes, comme avant', async () => {
    expect(await chercher('KRD_2')).toEqual(['KRD_2']);
    expect(await chercher('parc')).toEqual(['KRD_2']);
  });
});

describe('Saisies particulières', () => {
  it('% et _ sont cherchés tels quels, pas comme jokers', async () => {
    expect(await chercher('%')).toEqual([]);
    expect(await chercher('K_D')).toEqual([]);
  });

  it('espaces seuls ou ponctuation seule : pas de filtre', async () => {
    expect(await chercher('   ')).toHaveLength(4);
    expect(await chercher('. ,')).toHaveLength(4);
  });

  it('rien ne correspond → liste vide, total 0', async () => {
    const r = await request(app).get('/api/v1/moustiques?search=hdjqh').set('Authorization', `Bearer ${jeton}`);
    expect(r.body).toMatchObject({ total: 0, moustiques: [] });
  });
});
