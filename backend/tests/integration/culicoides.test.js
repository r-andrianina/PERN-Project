// Culicoides : table propre depuis le 2026-12-04, comme les phlébotomes —
// CRUD, statut abdominal de Dyce réservé aux femelles, taxonomie de type
// « culicoide », exploration, export, droits par type de spécimen.

const ExcelJS = require('exceljs');
const bcrypt  = require('bcryptjs');
const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ctx;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  jeton = await connecter();

  const type    = await prisma.typeMethodeCollecte.findFirst({ where: { code: 'CDC' } });
  const projet  = await prisma.projet.create({ data: { code: 'BTV', nom: 'BTV' } });
  const mission = await prisma.mission.create({
    data: { ordreMission: 'OM-BTV', projetId: projet.id, dateDebut: new Date('2026-11-01') },
  });
  const loc = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Ambatondrazaka' } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: loc.id, typeMethodeId: type.id, numero: 1, datePose: new Date('2026-11-01'), dateReleve: new Date('2026-11-02') },
  });

  // Branche « culicoide » du dictionnaire, comme la crée la migration
  const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Diptera', type: 'culicoide' } });
  const fam   = await prisma.taxonomieSpecimen.create({ data: { niveau: 'famille', nom: 'Ceratopogonidae', type: 'culicoide', parentId: ordre.id } });
  const sf    = await prisma.taxonomieSpecimen.create({ data: { niveau: 'sous_famille', nom: 'Ceratopogoninae', type: 'culicoide', parentId: fam.id } });
  const genre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Culicoides', type: 'culicoide', parentId: sf.id } });
  const espece = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'imicola', type: 'culicoide', parentId: genre.id } });

  // Un autre Ceratopogonidae, qui reste « autre » : à refuser
  const autre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Diptera', type: 'autre' } });
  const forci = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Forcipomyia', type: 'autre', parentId: autre.id } });

  ctx = { methode, genre, espece, forci };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const auth  = (r, j = jeton) => r.set('Authorization', `Bearer ${j}`);
const creer = (corps) => auth(request(app).post('/api/v1/culicoides'))
  .send({ methodeId: ctx.methode.id, taxonomieId: ctx.espece.id, ...corps });

describe('Saisie', () => {
  it('enregistre un Culicoides avec ses caractères propres', async () => {
    const r = await creer({ sexe: 'F', stade: 'A', statutAbdominal: 'pare', montage: true });
    expect(r.status).toBe(201);
    expect(r.body.culicoide).toMatchObject({ statutAbdominal: 'pare', montage: true, sexe: 'F' });
  });

  it('refuse un statut abdominal pour un mâle', async () => {
    expect((await creer({ sexe: 'M', statutAbdominal: 'nullipare' })).status).toBe(400);
  });

  it('refuse une valeur hors de la classification de Dyce', async () => {
    expect((await creer({ sexe: 'F', statutAbdominal: 'a_jeun' })).status).toBe(400);
  });

  it('refuse une taxonomie qui n\'est pas un Culicoides (Forcipomyia)', async () => {
    expect((await creer({ taxonomieId: ctx.forci.id })).status).toBe(400);
  });

  // Rangement : boîte de tubes seulement, jamais en plaque à puits (2026-12-04).
  it('refuse une plaque à puits, à la saisie comme en déplacement', async () => {
    const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
    const plaque = await prisma.container.create({ data: { code: 'P-T', type: 'PLAQUE', capacity: 96, missionId } });
    const r = await creer({ containerId: plaque.id, position: 'A1' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/boîte de tubes/);
    expect(await prisma.culicoide.count()).toBe(0);

    const ok = await creer({});
    expect(ok.status).toBe(201);
    const id = (await prisma.culicoide.findFirst()).id;
    const d = await auth(request(app).put(`/api/v1/culicoides/${id}`)).send({ containerId: plaque.id, position: 'A1' });
    expect(d.status).toBe(400);
  });

  it('accepte une boîte de tubes', async () => {
    const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
    const boite = await prisma.container.create({ data: { code: 'B-T', type: 'BOITE', capacity: 81, missionId } });
    const r = await creer({ containerId: boite.id, position: '1-1' });
    expect(r.status).toBe(201);
  });

  it('accepte une identification au genre (Culicoides sp.)', async () => {
    expect((await creer({ taxonomieId: ctx.genre.id })).status).toBe(201);
  });

  it('passer une femelle en mâle sans effacer le statut est refusé', async () => {
    const c = await creer({ sexe: 'F', statutAbdominal: 'gravide' });
    const url = `/api/v1/culicoides/${c.body.culicoide.id}`;
    expect((await auth(request(app).put(url)).send({ sexe: 'M' })).status).toBe(400);
    expect((await auth(request(app).put(url)).send({ sexe: 'M', statutAbdominal: null })).status).toBe(200);
  });
});

describe('Liste, exploration, suppression groupée', () => {
  it('liste les Culicoides sous la clé « culicoides »', async () => {
    await creer({ sexe: 'F' });
    const r = await auth(request(app).get('/api/v1/culicoides'));
    expect(r.status).toBe(200);
    expect(r.body.culicoides).toHaveLength(1);
  });

  it('apparaît dans l\'exploration comme un type à part', async () => {
    await creer({ sexe: 'F', statutAbdominal: 'gorgee' });
    const r = await auth(request(app).get('/api/v1/recherche/specimens?types=culicoide'));
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ _type: 'culicoide', genre: 'Culicoides', espece: 'imicola', statutAbdominal: 'gorgee' });
  });

  it('suppression groupée', async () => {
    const a = await creer({}); const b = await creer({});
    const r = await auth(request(app).delete('/api/v1/culicoides/bulk')).send({ ids: [a.body.culicoide.id, b.body.culicoide.id] });
    expect(r.status).toBe(200);
    expect(await prisma.culicoide.count()).toBe(0);
  });

  it('compte dans le tableau de bord', async () => {
    await creer({ nombre: 4 });
    const r = await auth(request(app).get('/api/v1/dashboard/stats'));
    expect(r.body.totaux.culicoides).toBe(4);
  });
});

describe('Export', () => {
  it('colonnes propres aux Culicoides, valeurs en clair', async () => {
    await creer({ sexe: 'F', statutAbdominal: 'nullipare', montage: false });
    const r = await auth(request(app).get('/api/v1/culicoides/export'))
      .buffer(true).parse((res, cb) => { const m = []; res.on('data', (c) => m.push(c)); res.on('end', () => cb(null, Buffer.concat(m))); });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    const ws = wb.worksheets[0];
    const entetes = ws.getRow(1).values.slice(1);
    const ligne = Object.fromEntries(entetes.map((h, i) => [h, ws.getRow(2).values[i + 1]]));
    expect(ligne).toMatchObject({ Genre: 'Culicoides', Espèce: 'imicola', 'Statut abdominal': 'Nullipare', 'Monté sur lame': 'Non' });
  });
});

describe('Droits par type de spécimen', () => {
  it('un opérateur sans accès « culicoide » est refusé', async () => {
    const passwordHash = await bcrypt.hash('TestIntegr8!', 10);
    await prisma.user.create({
      data: { nom: 'Op', prenom: 'Sans', email: 'op@test.local', passwordHash, role: 'technicien', actif: true, specimensAutorises: ['moustique'] },
    });
    const j = await connecter('op@test.local');
    expect((await auth(request(app).get('/api/v1/culicoides'), j)).status).toBe(403);
  });
});
