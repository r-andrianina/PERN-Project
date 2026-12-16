// Phlébotomes : table propre depuis le 2026-12-04, comme moustiques, tiques
// et puces — CRUD, état abdominal réservé aux femelles, taxonomie de type
// « phlebotome », exploration, export, droits par type de spécimen.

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
  const projet  = await prisma.projet.create({ data: { code: 'LEISH', nom: 'LEISH' } });
  const mission = await prisma.mission.create({
    data: { ordreMission: 'OM-LEISH', projetId: projet.id, dateDebut: new Date('2026-11-01') },
  });
  const loc = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Ankarana' } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: loc.id, typeMethodeId: type.id, numero: 1, datePose: new Date('2026-11-01'), dateReleve: new Date('2026-11-02') },
  });

  // Branche « phlebotome » du dictionnaire, comme la crée la migration
  const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Diptera', type: 'phlebotome' } });
  const fam   = await prisma.taxonomieSpecimen.create({ data: { niveau: 'famille', nom: 'Psychodidae', type: 'phlebotome', parentId: ordre.id } });
  const sf    = await prisma.taxonomieSpecimen.create({ data: { niveau: 'sous_famille', nom: 'Phlebotominae', type: 'phlebotome', parentId: fam.id } });
  const genre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Sergentomyia', type: 'phlebotome', parentId: sf.id } });
  const espece = await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'clydei', type: 'phlebotome', parentId: genre.id } });

  // Une taxonomie d'un autre type, à refuser
  const autre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Diptera', type: 'autre' } });
  const psy   = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Psychoda', type: 'autre', parentId: autre.id } });

  ctx = { methode, genre, espece, psy, projet };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const auth  = (r, j = jeton) => r.set('Authorization', `Bearer ${j}`);
const creer = (corps) => auth(request(app).post('/api/v1/phlebotomes'))
  .send({ methodeId: ctx.methode.id, taxonomieId: ctx.espece.id, ...corps });

describe('Saisie', () => {
  it('enregistre un phlébotome avec ses caractères propres', async () => {
    const r = await creer({ sexe: 'F', stade: 'A', etatAbdominal: 'gorge', montage: true });
    expect(r.status).toBe(201);
    expect(r.body.phlebotome).toMatchObject({ etatAbdominal: 'gorge', montage: true, sexe: 'F' });
  });

  it('refuse un état abdominal pour un mâle', async () => {
    const r = await creer({ sexe: 'M', etatAbdominal: 'gravide' });
    expect(r.status).toBe(400);
  });

  it('refuse une valeur d\'état abdominal hors liste', async () => {
    const r = await creer({ sexe: 'F', etatAbdominal: 'Gorgée' });
    expect(r.status).toBe(400);
  });

  it('refuse une taxonomie qui n\'est pas un phlébotome', async () => {
    const r = await creer({ taxonomieId: ctx.psy.id });
    expect(r.status).toBe(400);
  });

  // Rangement : boîte de tubes seulement, jamais en plaque à puits (2026-12-04).
  it('refuse une plaque à puits, à la saisie comme en déplacement', async () => {
    const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
    const plaque = await prisma.container.create({ data: { code: 'P-T', type: 'PLAQUE', capacity: 96, missionId } });
    const r = await creer({ containerId: plaque.id, position: 'A1' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/boîte de tubes/);
    expect(await prisma.phlebotome.count()).toBe(0);

    const ok = await creer({});
    expect(ok.status).toBe(201);
    const id = (await prisma.phlebotome.findFirst()).id;
    const d = await auth(request(app).put(`/api/v1/phlebotomes/${id}`)).send({ containerId: plaque.id, position: 'A1' });
    expect(d.status).toBe(400);
  });

  it('accepte une boîte de tubes', async () => {
    const { missionId } = await prisma.localite.findUnique({ where: { id: ctx.methode.localiteId } });
    const boite = await prisma.container.create({ data: { code: 'B-T', type: 'BOITE', capacity: 81, missionId } });
    const r = await creer({ containerId: boite.id, position: '1-1' });
    expect(r.status).toBe(201);
  });

  it('accepte une identification au genre (Sergentomyia sp.)', async () => {
    const r = await creer({ taxonomieId: ctx.genre.id });
    expect(r.status).toBe(201);
  });

  it('passer une femelle gorgée en mâle sans effacer l\'état est refusé', async () => {
    const c = await creer({ sexe: 'F', etatAbdominal: 'a_jeun' });
    const r = await auth(request(app).put(`/api/v1/phlebotomes/${c.body.phlebotome.id}`)).send({ sexe: 'M' });
    expect(r.status).toBe(400);
    const ok = await auth(request(app).put(`/api/v1/phlebotomes/${c.body.phlebotome.id}`)).send({ sexe: 'M', etatAbdominal: null });
    expect(ok.status).toBe(200);
  });
});

describe('Liste, exploration, suppression groupée', () => {
  it('liste les phlébotomes sous la clé « phlebotomes »', async () => {
    await creer({ sexe: 'F' });
    const r = await auth(request(app).get('/api/v1/phlebotomes'));
    expect(r.status).toBe(200);
    expect(r.body.phlebotomes).toHaveLength(1);
  });

  it('apparaît dans l\'exploration comme un type à part', async () => {
    await creer({ sexe: 'F', etatAbdominal: 'gravide' });
    const r = await auth(request(app).get('/api/v1/recherche/specimens?types=phlebotome'));
    expect(r.status).toBe(200);
    expect(r.body.items).toHaveLength(1);
    expect(r.body.items[0]).toMatchObject({ _type: 'phlebotome', genre: 'Sergentomyia', espece: 'clydei', etatAbdominal: 'gravide' });
  });

  it('suppression groupée', async () => {
    const a = await creer({}); const b = await creer({});
    const r = await auth(request(app).delete('/api/v1/phlebotomes/bulk')).send({ ids: [a.body.phlebotome.id, b.body.phlebotome.id] });
    expect(r.status).toBe(200);
    expect(await prisma.phlebotome.count()).toBe(0);
  });

  it('compte dans le tableau de bord', async () => {
    await creer({ nombre: 3 });
    const r = await auth(request(app).get('/api/v1/dashboard/stats'));
    expect(r.body.totaux.phlebotomes).toBe(3);
  });
});

describe('Export', () => {
  it('colonnes propres aux phlébotomes, valeurs en clair', async () => {
    await creer({ sexe: 'F', etatAbdominal: 'semi_gravide', montage: false });
    const r = await auth(request(app).get('/api/v1/phlebotomes/export'))
      .buffer(true).parse((res, cb) => { const m = []; res.on('data', (c) => m.push(c)); res.on('end', () => cb(null, Buffer.concat(m))); });
    expect(r.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    const ws = wb.worksheets[0];
    const entetes = ws.getRow(1).values.slice(1);
    const ligne = Object.fromEntries(entetes.map((h, i) => [h, ws.getRow(2).values[i + 1]]));
    expect(ligne).toMatchObject({ Genre: 'Sergentomyia', Espèce: 'clydei', 'État abdominal': 'Semi-gravide', 'Monté sur lame': 'Non' });
  });
});

describe('Droits par type de spécimen', () => {
  it('un opérateur sans accès « phlebotome » est refusé', async () => {
    const passwordHash = await bcrypt.hash('TestIntegr8!', 10);
    await prisma.user.create({
      data: { nom: 'Op', prenom: 'Sans', email: 'op@test.local', passwordHash, role: 'technicien', actif: true, specimensAutorises: ['moustique'] },
    });
    const j = await connecter('op@test.local');
    const r = await auth(request(app).get('/api/v1/phlebotomes'), j);
    expect(r.status).toBe(403);
  });
});
