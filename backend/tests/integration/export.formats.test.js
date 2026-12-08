// Formats d'export par projet de l'Exploration (2026-12-08) — VectorGrid
// provisoire : colonnes du format IPM, vocabulaire anglais, moustiques seuls,
// filtres de l'écran respectés.

const ExcelJS = require('exceljs');
const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ctx;

beforeEach(async () => {
  await resetBase();
  const seed = await seedReferentiel();
  jeton = await connecter();

  const { cdc } = seed;
  const projet  = await prisma.projet.create({ data: { code: 'VECTORGRID', nom: 'VectorGrid AFRICA' } });
  const autreP  = await prisma.projet.create({ data: { code: 'AUTRE', nom: 'Autre projet' } });
  const mission = await prisma.mission.create({
    data: { ordreMission: 'OM-VG-1', projetId: projet.id, dateDebut: new Date('2026-11-01') },
  });
  const mission2 = await prisma.mission.create({
    data: { ordreMission: 'OM-AUTRE', projetId: autreP.id, dateDebut: new Date('2026-11-01') },
  });
  const loc = await prisma.localite.create({
    data: { missionId: mission.id, nom: 'Tsararano', code: 'TSA', region: 'Boeny', district: 'Marovoay', commune: 'Marovoay', fokontany: 'Tsararano', latitude: -16.1, longitude: 46.6, altitudeM: 26 },
  });
  const loc2 = await prisma.localite.create({ data: { missionId: mission2.id, nom: 'Ailleurs' } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: loc.id, typeMethodeId: cdc.id, numero: 1, interieurExterieur: 'exterieur', datePose: new Date('2026-11-01'), dateReleve: new Date('2026-11-02') },
  });
  const methode2 = await prisma.methodeCollecte.create({
    data: { localiteId: loc2.id, typeMethodeId: cdc.id, numero: 1, datePose: new Date('2026-11-01'), dateReleve: new Date('2026-11-02') },
  });

  // Anopheles vient du référentiel de test (helpers.seedReferentiel).
  const { genre } = seed;
  const complexe = await prisma.taxonomieSpecimen.create({ data: { niveau: 'complexe', nom: 'gambiae', type: 'moustique', parentId: genre.id } });
  const funestus = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'funestus', type: 'moustique', parentId: genre.id } });
  const tiqueG = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Amblyomma', type: 'tique' } });

  const solution = await prisma.solutionConservation.create({ data: { nom: 'Ethanol 95%' } });

  ctx = { projet, methode, methode2, genre, complexe, funestus, tiqueG, solution };
});

afterAll(async () => {
  await prisma.$disconnect();
});

// `localiteId` est une copie obligatoire de celle de la méthode (unicité du SERIES).
const avecLocalite = async (data) => {
  const m = await prisma.methodeCollecte.findUnique({ where: { id: data.methodeId } });
  return { ...data, localiteId: m.localiteId };
};
const moustique = async (data) => prisma.moustique.create({ data: await avecLocalite(data) });
const tique     = async (data) => prisma.tique.create({ data: await avecLocalite(data) });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);
const binaire = (r) => r.buffer(true).parse((res, cb) => {
  const m = []; res.on('data', (c) => m.push(c)); res.on('end', () => cb(null, Buffer.concat(m)));
});

async function lire(query) {
  const r = await binaire(auth(request(app).get('/api/v1/recherche/specimens/export').query(query)));
  expect(r.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(r.body);
  const ws = wb.worksheets[0];
  const entetes = ws.getRow(1).values.slice(1);
  const lignes = [];
  for (let i = 2; i <= ws.rowCount; i++) {
    const v = ws.getRow(i).values;
    lignes.push(Object.fromEntries(entetes.map((h, j) => [h, v[j + 1] ?? ''])));
  }
  return { ws, entetes, lignes, r };
}

describe('Formats d\'export par projet', () => {
  it('liste les formats disponibles, sans les fonctions de colonnes', async () => {
    const r = await auth(request(app).get('/api/v1/recherche/formats-export'));
    expect(r.status).toBe(200);
    const vg = r.body.formats.find((f) => f.code === 'vectorgrid');
    expect(vg).toMatchObject({ libelle: 'VectorGrid', provisoire: true, types: ['moustique'], projets: ['VECTORGRID'] });
    expect(vg.colonnes).toBeUndefined();
  });

  it('VectorGrid : colonnes IPM et vocabulaire du modèle d\'import', async () => {
    await moustique({
      methodeId: ctx.methode.id, taxonomieId: ctx.complexe.id, idTerrain: 'VG-0001', nombre: 1,
      sexe: 'F', stade: 'A', repasSang: 'G', parite: 'Pare', organePreleve: 'Entier',
      solutionId: ctx.solution.id, trancheHoraire: 'h19_20', dateCollecte: new Date('2026-11-02'),
    });
    const { ws, entetes, lignes, r } = await lire({ format: 'vectorgrid' });
    expect(r.headers['content-disposition']).toMatch(/vectorgrid-\d{4}-\d{2}-\d{2}\.xlsx/);
    expect(ws.name).toBe('VectorGrid');
    expect(entetes.slice(0, 3)).toEqual(['SERIES', 'MISSION_ORDER_NUMBER', 'PROJET']);
    expect(lignes).toHaveLength(1);
    expect(lignes[0]).toMatchObject({
      SERIES: 'VG-0001', MISSION_ORDER_NUMBER: 'OM-VG-1', PROJET: 'VECTORGRID',
      COLLECTION_LOCATION: 'Boeny | Marovoay | Marovoay | Tsararano', WHAT_3_WORDS: 'TSA',
      DECIMAL_LATITUDE: -16.1, ELEVATION: 26, DATE_OF_COLLECTION: '2026-11-02',
      COLLECTION_METHOD: 'CDC', OUTDOORS_INDOORS: 'OUTDOORS', TIME_OF_COLLECTION: '20:00',
      SCIENTIFIC_NAME: 'Anopheles gambiae s.l.', GENUS: 'Anopheles', SPECIES: 'gambiae s.l.',
      SEX: 'FEMALE', LIFESTAGE: 'ADULT', BLOOD_MEAL: 'G', PARITY: 'Pare',
      ORGANISM_PART: 'WHOLE_ORGANISM', PRESERVATIVE_SOLUTION: '95%_ETHANOL',
    });
  });

  it('espèce non déterminée : « sp. » dans le nom, SPECIES vide', async () => {
    await moustique({ methodeId: ctx.methode.id, taxonomieId: ctx.genre.id, nombre: 3, sexe: 'M', stade: 'A' });
    const { lignes } = await lire({ format: 'vectorgrid' });
    expect(lignes[0]).toMatchObject({ SCIENTIFIC_NAME: 'Anopheles sp.', GENUS: 'Anopheles', SPECIES: '', NUMBER: 3, SEX: 'MALE' });
  });

  it('respecte les filtres de l\'écran (projet)', async () => {
    await moustique({ methodeId: ctx.methode.id,  taxonomieId: ctx.funestus.id, idTerrain: 'DANS', nombre: 1, sexe: 'F', stade: 'A' });
    await moustique({ methodeId: ctx.methode2.id, taxonomieId: ctx.funestus.id, idTerrain: 'HORS', nombre: 1, sexe: 'F', stade: 'A' });
    const { lignes } = await lire({ format: 'vectorgrid', projetId: ctx.projet.id });
    expect(lignes.map((l) => l.SERIES)).toEqual(['DANS']);
  });

  it('n\'exporte que les moustiques, même si d\'autres types sont cochés', async () => {
    await moustique({ methodeId: ctx.methode.id, taxonomieId: ctx.funestus.id, idTerrain: 'M1', nombre: 1, sexe: 'F', stade: 'A' });
    await tique({ methodeId: ctx.methode.id, taxonomieId: ctx.tiqueG.id, idTerrain: 'T1', nombre: 1, sexe: 'F', stade: 'A' });
    const { lignes } = await lire({ format: 'vectorgrid', types: 'moustique,tique' });
    expect(lignes.map((l) => l.SERIES)).toEqual(['M1']);
  });

  it('refuse en JSON lisible un export sans type compatible, ou un format inconnu', async () => {
    const r1 = await auth(request(app).get('/api/v1/recherche/specimens/export').query({ format: 'vectorgrid', types: 'tique' }));
    expect(r1.status).toBe(400);
    expect(r1.body.error).toMatch(/VectorGrid/);
    const r2 = await auth(request(app).get('/api/v1/recherche/specimens/export').query({ format: 'inconnu' }));
    expect(r2.status).toBe(400);
  });

  // La promesse du format provisoire : le fichier se réimporte tel quel.
  it('le fichier VectorGrid passe la validation d\'import sans erreur', async () => {
    await moustique({
      methodeId: ctx.methode.id, taxonomieId: ctx.funestus.id, idTerrain: 'RT-0001', nombre: 1,
      sexe: 'F', stade: 'A', repasSang: 'N', organePreleve: 'Entier', solutionId: ctx.solution.id,
      dateCollecte: new Date('2026-11-02'),
    });
    const r = await binaire(auth(request(app).get('/api/v1/recherche/specimens/export').query({ format: 'vectorgrid' })));
    expect(r.status).toBe(200);
    // Le spécimen retiré, le même SERIES redevient libre : la validation ne
    // doit plus rien trouver à redire.
    await prisma.moustique.deleteMany({});
    const v = await auth(request(app).post('/api/v1/import/moustiques/validate')).attach('file', r.body, 'vectorgrid.xlsx');
    expect(v.status).toBe(200);
    const erreurs = (v.body.logs ?? []).filter((l) => l.niveau === 'erreur' || l.type === 'error');
    expect({ erreurs: v.body.erreurs, valid: v.body.valid, detail: erreurs }).toEqual({ erreurs: 0, valid: 1, detail: [] });
  });

  describe('Sanger (provisoire)', () => {
    const plaque = async (code) => {
      const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
      return prisma.container.create({ data: { code, type: 'PLAQUE', capacity: 96, missionId } });
    };

    it('une ligne par puits, plaques seulement, triées plaque puis puits colonne par colonne', async () => {
      const p1 = await plaque('P_0001');
      const p2 = await plaque('P_0002');
      const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
      const boite = await prisma.container.create({ data: { code: 'B_0001', type: 'BOITE', capacity: 81, missionId } });
      const base = { methodeId: ctx.methode.id, taxonomieId: ctx.funestus.id, nombre: 1, sexe: 'F', stade: 'A' };
      // Créés dans le désordre : l'ordre du fichier vient du tri, pas de la saisie.
      await moustique({ ...base, idTerrain: 'S4', containerId: p2.id, position: 'A1' });
      await moustique({ ...base, idTerrain: 'S3', containerId: p1.id, position: 'A2' });
      await moustique({ ...base, idTerrain: 'S2', containerId: p1.id, position: 'B1' });
      await moustique({ ...base, idTerrain: 'S1', containerId: p1.id, position: 'A1' });
      await moustique({ ...base, idTerrain: 'TUBE', containerId: boite.id, position: '1-1' });
      await moustique({ ...base, idTerrain: 'SANS' });

      const { ws, entetes, lignes } = await lire({ format: 'sanger' });
      expect(ws.name).toBe('Sanger');
      expect(entetes.slice(0, 3)).toEqual(['RACK_OR_PLATE_ID', 'TUBE_OR_WELL_ID', 'SERIES']);
      expect(lignes.map((l) => [l.RACK_OR_PLATE_ID, l.TUBE_OR_WELL_ID, l.SERIES])).toEqual([
        ['P_0001', 'A1', 'S1'],
        ['P_0001', 'B1', 'S2'],
        ['P_0001', 'A2', 'S3'],
        ['P_0002', 'A1', 'S4'],
      ]);
    });

    it('COLLECTED_BY donne l\'équipe de la mission', async () => {
      const chef = await prisma.personnel.create({ data: { nom: 'Rakoto' } });
      const agent = await prisma.personnel.create({ data: { nom: 'Rabe' } });
      const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
      await prisma.mission.update({ where: { id: missionId }, data: { chefMissionId: chef.id } });
      await prisma.missionAgent.create({ data: { missionId, personnelId: agent.id } });
      const p = await plaque('P_0001');
      await moustique({ methodeId: ctx.methode.id, taxonomieId: ctx.funestus.id, nombre: 1, sexe: 'F', stade: 'A', containerId: p.id, position: 'A1' });
      const { lignes } = await lire({ format: 'sanger' });
      expect(lignes[0].COLLECTED_BY).toBe('Rakoto, Rabe');
    });
  });

  it('l\'export standard reste inchangé sans paramètre format', async () => {
    await moustique({ methodeId: ctx.methode.id, taxonomieId: ctx.funestus.id, nombre: 1, sexe: 'F', stade: 'A' });
    const { entetes } = await lire({});
    expect(entetes.slice(0, 3)).toEqual(['Type', 'ID', 'ID terrain']);
  });
});
