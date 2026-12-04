// Complexes d'espèces (2026-12-04) : An. gambiae s.l. ne doit plus être
// enregistré ni affiché comme l'espèce gambiae au sens strict.
//
// Branche de test : Anopheles › Cellia › [complexe gambiae] › gambiae, arabiensis
//                   Anopheles › Cellia › funestus   (pas de complexe : cas de repli)

const {
  resetBase, seedReferentiel, connecter, fabriquerXlsx, importer, prisma, app, request,
} = require('./helpers');
const { resolveSpecimenTaxonomyId } = require('../../src/utils/taxonomyResolve');

let jeton;
let ctx;

beforeEach(async () => {
  await resetBase();
  const ref = await seedReferentiel();
  jeton = await connecter();

  // Le seed crée gambiae directement sous Cellia : on le range dans un
  // complexe, comme le fait scripts/complexes-especes.js.
  const complexe = await prisma.taxonomieSpecimen.create({
    data: { niveau: 'complexe', nom: 'gambiae', parentId: ref.sousGenre.id },
  });
  await prisma.taxonomieSpecimen.update({ where: { id: ref.espece.id }, data: { parentId: complexe.id } });
  const arabiensis = await prisma.taxonomieSpecimen.create({
    data: { niveau: 'espece', nom: 'arabiensis', parentId: complexe.id },
  });
  const funestus = await prisma.taxonomieSpecimen.create({
    data: { niveau: 'espece', nom: 'funestus', parentId: ref.sousGenre.id },
  });
  ctx = { ...ref, complexe, gambiae: ref.espece, arabiensis, funestus };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);

describe('Résolution d\'un nom vers espèce ou complexe', () => {
  const resoudre = (espece) => resolveSpecimenTaxonomyId({ type: undefined, genre: 'Anopheles', espece });

  it('« gambiae » sans mention → le complexe (la morphologie ne permet pas mieux)', async () => {
    expect(await resoudre('gambiae')).toBe(ctx.complexe.id);
  });

  it('« gambiae s.l. » → le complexe', async () => {
    expect(await resoudre('gambiae s.l.')).toBe(ctx.complexe.id);
  });

  it('« gambiae s.s. » → l\'espèce au sens strict, rangée dans le complexe', async () => {
    expect(await resoudre('gambiae s.s.')).toBe(ctx.gambiae.id);
  });

  it('une autre espèce du complexe est prise telle qu\'écrite', async () => {
    expect(await resoudre('arabiensis')).toBe(ctx.arabiensis.id);
  });

  it('« sp » → le genre', async () => {
    expect(await resoudre('sp')).toBe(ctx.genre.id);
  });

  it('« funestus s.l. » sans complexe défini → l\'espèce, faute de mieux', async () => {
    expect(await resoudre('funestus s.l.')).toBe(ctx.funestus.id);
  });
});

describe('Import Excel', () => {
  it('rattache au complexe, garde le s.s., et explique chaque choix dans le rapport', async () => {
    const buffer = await fabriquerXlsx([
      { series: 'CX_1', taxo: 'Anopheles gambiae s.l.', espece: '' },
      { series: 'CX_2', taxo: 'Anopheles gambiae',      espece: '' },
      { series: 'CX_3', taxo: 'Anopheles gambiae s.s.', espece: '' },
      { series: 'CX_4', taxo: 'Anopheles funestus s.l.', espece: '' },
    ]);
    const r = await importer(jeton, buffer);
    expect(r.status).toBe(200);

    const taxoDe = async (idTerrain) => (await prisma.moustique.findFirst({ where: { idTerrain } })).taxonomieId;
    expect(await taxoDe('CX_1')).toBe(ctx.complexe.id);
    expect(await taxoDe('CX_2')).toBe(ctx.complexe.id);
    expect(await taxoDe('CX_3')).toBe(ctx.gambiae.id);
    expect(await taxoDe('CX_4')).toBe(ctx.funestus.id);

    const codes = r.body.logs.map((l) => l.code);
    expect(codes).toContain('TAXO_RATTACHE_COMPLEXE');   // CX_2 : pourquoi « s.l. »
    expect(codes).toContain('TAXO_COMPLEXE_INCONNU');    // CX_4 : complexe absent
  });
});

describe('Affichage', () => {
  it('liste et export distinguent s.l. et s.s.', async () => {
    const buffer = await fabriquerXlsx([
      { series: 'AF_1', taxo: 'Anopheles gambiae', espece: '' },
      { series: 'AF_2', taxo: 'Anopheles gambiae s.s.', espece: '' },
      { series: 'AF_3', taxo: 'Anopheles sp', espece: '' },
    ]);
    expect((await importer(jeton, buffer)).status).toBe(200);

    const r = await auth(request(app).get('/api/v1/recherche/specimens?limit=50'));
    expect(r.status).toBe(200);
    const parId = Object.fromEntries(r.body.items.map((s) => [s.idTerrain, s]));
    expect(parId.AF_1).toMatchObject({ genre: 'Anopheles', espece: 'gambiae s.l.' });
    expect(parId.AF_2).toMatchObject({ genre: 'Anopheles', espece: 'gambiae s.s.' });
    expect(parId.AF_3).toMatchObject({ genre: 'Anopheles', espece: 'sp.' });
  });

  it('un filtre sur le complexe compte aussi ses espèces membres', async () => {
    const buffer = await fabriquerXlsx([
      { series: 'FI_1', taxo: 'Anopheles gambiae', espece: '' },
      { series: 'FI_2', taxo: 'Anopheles arabiensis', espece: '' },
      { series: 'FI_3', taxo: 'Anopheles funestus', espece: '' },
    ]);
    expect((await importer(jeton, buffer)).status).toBe(200);

    const r = await auth(request(app).get(`/api/v1/recherche/specimens?taxonomieId=${ctx.complexe.id}&limit=50`));
    expect(r.body.items.map((s) => s.idTerrain).sort()).toEqual(['FI_1', 'FI_2']);
  });
});

describe('Dictionnaire', () => {
  const base = '/api/v1/dictionnaire/taxonomie-specimens';

  it('accepte un complexe sous un sous-genre, et une espèce dans un complexe', async () => {
    const c = await auth(request(app).post(base)).send({ niveau: 'complexe', nom: 'coustani', parentId: ctx.sousGenre.id });
    expect(c.status).toBe(201);
    const e = await auth(request(app).post(base)).send({ niveau: 'espece', nom: 'coustani', parentId: c.body.item.id });
    expect(e.status).toBe(201);
  });

  it('refuse un complexe hors d\'un genre ou d\'un sous-genre', async () => {
    const r = await auth(request(app).post(base)).send({ niveau: 'complexe', nom: 'x', parentId: ctx.gambiae.id });
    expect(r.status).toBe(400);
  });

  it('range une espèce existante dans un complexe (champ « Complexe » de l\'écran)', async () => {
    const r = await auth(request(app).put(`${base}/${ctx.funestus.id}`)).send({ parentId: ctx.complexe.id });
    expect(r.status).toBe(200);
    expect((await prisma.taxonomieSpecimen.findUnique({ where: { id: ctx.funestus.id } })).parentId).toBe(ctx.complexe.id);
  });

  it('le sélecteur d\'espèce propose complexe, espèces et genre, avec de quoi remonter au genre', async () => {
    const r = await auth(request(app).get(base)).query({ niveau: 'complexe,espece,genre', light: 'true', search: 'gamb' });
    expect(r.status).toBe(200);
    const niveaux = r.body.items.map((i) => i.niveau).sort();
    expect(niveaux).toEqual(['complexe', 'espece']);
    // espece › complexe › sous_genre › genre : trois parents chargés
    const sp = r.body.items.find((i) => i.niveau === 'espece');
    expect(sp.parent.parent.parent.nom).toBe('Anopheles');
  });
});
