// Dates d'une méthode de collecte (2026-12-10).
//
// Verrouille :
// · on ne saisit que la date de collecte ; la pose en découle selon le type
//   (veille pour un piège de nuit, jour même pour une collecte ponctuelle) ;
// · corriger la date d'une méthode entraîne celle de ses spécimens ;
// · une méthode planifiée sans date reçoit celle de son premier spécimen, et ne
//   peut plus couvrir plusieurs nuits (ni par saisie, ni par import Excel) ;
// · changer le régime d'un type recalcule la pose de ses méthodes.

const ExcelJS = require('exceljs');
const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let localite;
let ponctuel;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  ponctuel = await prisma.typeMethodeCollecte.create({ data: { code: 'PRISE-HOTE', nom: 'Collecte sur hôte', nocturne: false } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);
const jour = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

const creerMethode = (corps) => auth(request(app).post('/api/v1/methodes')).send({ localiteId: localite.id, ...corps });
const lire = (id) => prisma.methodeCollecte.findUnique({ where: { id } });
const creerMoustique = (methodeId, corps = {}) => auth(request(app).post('/api/v1/moustiques'))
  .send({ methodeId, taxonomieId: ref.espece.id, nombre: 1, sexe: 'F', ...corps });

describe('La date de pose découle du type', () => {
  it('piège de nuit : posé la veille de la collecte', async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id, dateReleve: '2026-03-01' });
    expect(r.status).toBe(201);
    const m = await lire(r.body.methode?.id ?? r.body.id);
    expect(jour(m.dateReleve)).toBe('2026-03-01');
    expect(jour(m.datePose)).toBe('2026-02-28');
  });

  it('collecte ponctuelle : pose = jour même', async () => {
    const r = await creerMethode({ typeMethodeId: ponctuel.id, dateReleve: '2026-03-01' });
    const m = await lire(r.body.methode?.id ?? r.body.id);
    expect(jour(m.datePose)).toBe('2026-03-01');
  });

  it('une date de pose envoyée est ignorée', async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id, dateReleve: '2026-03-01', datePose: '2025-01-01T00:00' });
    const m = await lire(r.body.methode?.id ?? r.body.id);
    expect(jour(m.datePose)).toBe('2026-02-28');
  });

  it('une méthode planifiée peut rester sans date', async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id });
    expect(r.status).toBe(201);
    const m = await lire(r.body.methode?.id ?? r.body.id);
    expect(m.dateReleve).toBeNull();
    expect(m.datePose).toBeNull();
  });
});

describe('Modifier une méthode', () => {
  let methode;
  beforeEach(async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id, dateReleve: '2026-03-01' });
    methode = await lire(r.body.methode?.id ?? r.body.id);
  });

  it('corriger la date entraîne la pose et les spécimens', async () => {
    const s = await creerMoustique(methode.id);
    expect(s.status).toBe(201);

    const r = await auth(request(app).put(`/api/v1/methodes/${methode.id}`)).send({ dateReleve: '2026-03-05' });
    expect(r.status).toBe(200);
    const m = await lire(methode.id);
    expect(jour(m.dateReleve)).toBe('2026-03-05');
    expect(jour(m.datePose)).toBe('2026-03-04');
    const moustiques = await prisma.moustique.findMany({ where: { methodeId: methode.id } });
    expect(moustiques.map((x) => jour(x.dateCollecte))).toEqual(['2026-03-05']);
  });

  it('refuse d\'effacer la date quand des spécimens y sont rattachés', async () => {
    await creerMoustique(methode.id);
    const r = await auth(request(app).put(`/api/v1/methodes/${methode.id}`)).send({ dateReleve: null });
    expect(r.status).toBe(400);
    expect(jour((await lire(methode.id)).dateReleve)).toBe('2026-03-01');
  });

  it('changer de type recalcule la pose', async () => {
    await auth(request(app).put(`/api/v1/methodes/${methode.id}`)).send({ typeMethodeId: ponctuel.id });
    expect(jour((await lire(methode.id)).datePose)).toBe('2026-03-01');
  });
});

describe('Méthode planifiée sans date', () => {
  let methodeId;
  beforeEach(async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id });
    methodeId = r.body.methode?.id ?? r.body.id;
    // L'import par méthode ne résout que les taxons typés « moustique ».
    await prisma.taxonomieSpecimen.updateMany({ data: { type: 'moustique' } });
  });

  it('le premier spécimen daté fixe la date, les suivants la suivent', async () => {
    expect((await creerMoustique(methodeId, { dateCollecte: '2026-04-10' })).status).toBe(201);
    const m = await lire(methodeId);
    expect(jour(m.dateReleve)).toBe('2026-04-10');
    expect(jour(m.datePose)).toBe('2026-04-09');

    expect((await creerMoustique(methodeId, { dateCollecte: '2026-04-12' })).status).toBe(201);
    const dates = (await prisma.moustique.findMany({ where: { methodeId } })).map((x) => jour(x.dateCollecte));
    expect(dates).toEqual(['2026-04-10', '2026-04-10']);
  });

  const fichier = async (dates) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Moustiques');
    ws.addRow(['Genre', 'Espece', 'Nombre', 'Sexe', 'Stade', 'Parite', 'Repas', 'Organe', 'Date', 'Notes']);
    for (const d of dates) ws.addRow([ref.genre.nom, ref.espece.nom, 1, 'F', null, null, null, null, new Date(`${d}T00:00:00Z`), null]);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const importerSurMethode = async (dates) => auth(request(app).post('/api/v1/moustiques/import'))
    .field('methodeId', String(methodeId))
    .attach('file', await fichier(dates), 'm.xlsx');

  it('import : une seule date fixe la méthode', async () => {
    const r = await importerSurMethode(['2026-05-02', '2026-05-02']);
    expect(r.status).toBe(201);
    expect(jour((await lire(methodeId)).dateReleve)).toBe('2026-05-02');
    const dates = (await prisma.moustique.findMany({ where: { methodeId } })).map((x) => jour(x.dateCollecte));
    expect(dates).toEqual(['2026-05-02', '2026-05-02']);
  });

  it('import : plusieurs dates sur une seule méthode sont refusées', async () => {
    const r = await importerSurMethode(['2026-05-02', '2026-05-03']);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/2 dates/);
    expect(await prisma.moustique.count({ where: { methodeId } })).toBe(0);
    expect((await lire(methodeId)).dateReleve).toBeNull();
  });
});

describe('Dictionnaire : régime du type', () => {
  it('passer un type en ponctuel recalcule la pose de ses méthodes', async () => {
    const r = await creerMethode({ typeMethodeId: ref.cdc.id, dateReleve: '2026-03-01' });
    const id = r.body.methode?.id ?? r.body.id;

    const u = await auth(request(app).put(`/api/v1/dictionnaire/types-methode/${ref.cdc.id}`)).send({ nocturne: false });
    expect(u.status).toBe(200);
    expect(jour((await lire(id)).datePose)).toBe('2026-03-01');

    await auth(request(app).put(`/api/v1/dictionnaire/types-methode/${ref.cdc.id}`)).send({ nocturne: true });
    expect(jour((await lire(id)).datePose)).toBe('2026-02-28');
  });
});
