// Fichier Excel des lignes à corriger — de bout en bout.
//
// Garantie vérifiée : le fichier téléchargé contient exactement les lignes que
// l'import refuse, cellules fautives surlignées, et une fois corrigé dans Excel
// il se réimporte tel quel, sans doubler les lignes déjà importées.

const ExcelJS = require('exceljs');
const {
  resetBase, seedReferentiel, connecter, fabriquerXlsx, importer,
  tubesDeLaMission, prisma, app, request,
} = require('./helpers');

let token;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  token = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const binaire = (res, cb) => {
  const morceaux = [];
  res.on('data', (m) => morceaux.push(m));
  res.on('end', () => cb(null, Buffer.concat(morceaux)));
};

const telecharger = (buffer, nom = 'terrain.xlsx') => request(app)
  .post('/api/v1/import/moustiques/lignes-a-corriger')
  .set('Authorization', `Bearer ${token}`)
  .attach('file', buffer, nom)
  .buffer(true)
  .parse(binaire);

const lire = async (buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb.worksheets[0];
};

const entetes = (ws) => {
  const out = {};
  ws.getRow(1).eachCell((c, i) => { out[c.value] = i; });
  return out;
};

// Ligne 2 valide, ligne 3 sans ordre de mission (refusée), ligne 4 valide avec
// un avertissement (nombre invalide, ramené à 1) : elle ne doit PAS figurer
// dans le fichier, elle est importée avec le fichier d'origine.
const fichierFautif = () => fabriquerXlsx([
  { series: 'ZZZ_1', mission: 'OM-C' },
  { series: 'ZZZ_2', mission: '' },
  { series: 'ZZZ_3', mission: 'OM-C', nombre: -4 },
]);

describe('aperçu', () => {
  it('annonce le nombre de lignes à corriger', async () => {
    const r = await request(app)
      .post('/api/v1/import/moustiques/validate')
      .set('Authorization', `Bearer ${token}`)
      .attach('file', await fichierFautif(), 'terrain.xlsx');
    expect(r.status).toBe(200);
    expect(r.body.lignesACorriger).toBe(1);
  });
});

describe('fichier des lignes à corriger', () => {
  it('ne contient que les lignes refusées, cellule fautive surlignée', async () => {
    const r = await telecharger(await fichierFautif());
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('terrain_a_corriger.xlsx');

    const ws = await lire(r.body);
    const h  = entetes(ws);
    expect(ws.actualRowCount).toBe(2); // en-tête + 1 ligne

    const ligne = ws.getRow(2);
    expect(ligne.getCell(h.SERIES).value).toBe('ZZZ_2');
    expect(ligne.getCell(h.LIGNE_ORIGINE).value).toBe(3);
    expect(String(ligne.getCell(h.PROBLEMES).value)).toContain('MISSION_MANQUANTE');

    const fautive = ligne.getCell(h.MISSION_ORDER_NUMBER);
    expect(fautive.fill?.fgColor?.argb).toBe('FFFFC7CE');
    expect(String(fautive.note?.texts?.map((t) => t.text).join('') ?? fautive.note)).toMatch(/MISSION_ORDER_NUMBER/);
    // Les autres cellules restent intactes et non surlignées.
    expect(ligne.getCell(h.SERIES).fill?.fgColor?.argb).toBeUndefined();
  });

  it('répond 404 quand aucune ligne n\'est refusée', async () => {
    const r = await telecharger(await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-C' }]));
    expect(r.status).toBe(404);
  });

  it('se réimporte une fois corrigé, sans doubler les lignes déjà importées', async () => {
    // Ordre réel de l'écran : le fichier se télécharge depuis le rapport
    // d'analyse, AVANT l'import. Analysé après, le fichier d'origine verrait
    // ses lignes valides refusées comme doublons de ce qui vient d'entrer.
    const origine = await fichierFautif();
    const ws = await lire((await telecharger(origine)).body);

    const premier = await importer(token, origine);
    expect(premier.body.imported).toBe(2);

    // Correction « dans Excel ».
    const h = entetes(ws);
    ws.getRow(2).getCell(h.MISSION_ORDER_NUMBER).value = 'OM-C';
    const corrige = Buffer.from(await ws.workbook.xlsx.writeBuffer());

    const second = await importer(token, corrige, 'terrain_a_corriger.xlsx');
    expect(second.status).toBe(200);
    expect(second.body.imported).toBe(1);
    expect(await tubesDeLaMission('OM-C')).toEqual(['ZZZ_1', 'ZZZ_3', 'ZZZ_2']);
  });

  it('est joint au résultat de l\'import, d\'après le verdict de l\'import lui-même', async () => {
    // Cas de l'utilisateur qui importe directement, sans passer par le bouton
    // du rapport : il ne doit pas perdre ses lignes refusées.
    const r = await importer(token, await fichierFautif(), 'terrain.xlsx');
    expect(r.status).toBe(200);
    expect(r.body.fichierACorriger).toEqual(expect.objectContaining({
      nom: 'terrain_a_corriger.xlsx', lignes: 1,
    }));

    const ws = await lire(Buffer.from(r.body.fichierACorriger.base64, 'base64'));
    const h  = entetes(ws);
    expect(ws.actualRowCount).toBe(2);
    // Les lignes importées (ZZZ_1, ZZZ_3) n'y sont PAS vues comme doublons.
    expect(ws.getRow(2).getCell(h.SERIES).value).toBe('ZZZ_2');
    expect(ws.getRow(2).getCell(h.MISSION_ORDER_NUMBER).fill?.fgColor?.argb).toBe('FFFFC7CE');
  });

  it('n\'est pas joint quand l\'import n\'a rien refusé', async () => {
    const r = await importer(token, await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-C' }]));
    expect(r.body.fichierACorriger).toBeNull();
  });

  it('au 2e tour, réutilise ses colonnes et garde la ligne d\'origine', async () => {
    const ws = await lire((await telecharger(await fichierFautif())).body);
    // L'utilisateur « corrige » mal : la ligne reste refusée.
    const tour1 = Buffer.from(await ws.workbook.xlsx.writeBuffer());

    const ws2 = await lire((await telecharger(tour1, 'terrain_a_corriger.xlsx')).body);
    const h   = entetes(ws2);
    expect(Object.keys(h).filter((k) => k === 'PROBLEMES')).toHaveLength(1);
    expect(ws2.getRow(1).cellCount).toBe(ws.getRow(1).cellCount);
    expect(ws2.getRow(2).getCell(h.LIGNE_ORIGINE).value).toBe(3);
  });
});
