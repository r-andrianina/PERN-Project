// Import Excel des tiques (2026-12-02).
//
// Le fichier de test reprend les particularités du fichier réel de l'équipe
// (Data_collection_in progess_19Aug2026, projet AFRICAM) : en-tête « Date od
// collect » avec sa faute de frappe, coordonnées tantôt nombres tantôt texte,
// « NA » partout, « ID stock » avec espace parasite, tubes « BIS », boîtes
// numérotées, statut « RNA » / « Whole body ».

const ExcelJS = require('exceljs');
const bcrypt  = require('bcryptjs');
const { resetBase, seedReferentiel, connecter, MDP_TEST, prisma, app, request } = require('./helpers');

const ENTETE = ['Projet', 'Date od collect', 'Region', 'District', 'Commune', 'Fokontany', 'Longitude', 'Latitude',
  'Altitude', 'ID host', 'ID stock', 'Box number', 'Number in stock', 'Tick species', 'Tick stase', 'Tick Sex',
  'Blood feeding', 'Status in the collection', 'Comment'];

const LIGNE = {
  projet: 'AFRICAM', date: new Date(Date.UTC(2024, 8, 27)), region: 'Menabe', district: 'Morondava',
  commune: 'Bemanonga', fkt: 'Marovoay', lon: '44.3665257', lat: '-20.3131529', alt: 'NA',
  hote: 'MR591', stock: ' TAR 1', box: 1, nb: 1, sp: 'Amblyomma variegatum', stase: 'Adult', sexe: 'M',
  sang: 'Non-engorged', statut: 'Whole body', comment: null,
};

async function fichier(lignes, entete = ENTETE) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Feuil1');
  ws.addRow(entete);
  for (const brute of lignes) {
    const l = { ...LIGNE, ...brute };
    ws.addRow([l.projet, l.date, l.region, l.district, l.commune, l.fkt, l.lon, l.lat, l.alt, l.hote, l.stock,
      l.box, l.nb, l.sp, l.stase, l.sexe, l.sang, l.statut, l.comment]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// Deux campagnes dans le Menabe (sept. 2024, mai 2025), plusieurs hôtes,
// une boîte partagée entre les deux campagnes.
const JEU = [
  { stock: ' TAR 1' },
  { stock: 'TAR 2', hote: 'MR591', sp: 'Rhipicephalus microplus', stase: 'Nymph', sexe: 'NA', sang: 'Engorged', nb: 3, statut: 'RNA', comment: 'Analyzed with the fluidigm' },
  { stock: 'TAR 96 BIS', hote: 'MR600', fkt: 'Marofandilia', commune: 'Marofandilia', lon: 44.5518904, lat: -20.1350874, alt: 12.11177283, date: new Date(Date.UTC(2024, 8, 20)), stase: 'Adult', sexe: 'F' },
  { stock: 'TAR 300', hote: 'AM001', date: new Date(Date.UTC(2025, 4, 22)), fkt: 'Sandrohy', commune: 'Belo sur Tsiribihina', district: 'Belo sur Tsiribihina', lon: '44.5551292', lat: '-19.6597383', stase: 'Larvae', sexe: 'NA', box: 2 },
  { stock: 'TAR 301', hote: 'AM002', date: new Date(Date.UTC(2025, 4, 23)), fkt: 'Sandrohy', commune: 'Belo sur Tsiribihina', district: 'Belo sur Tsiribihina', lon: '44.5551292', lat: '-19.6597383', box: 1 },
];

let jeton;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  await prisma.typeMethodeCollecte.create({ data: { code: 'PRISE-HOTE', nom: 'Collecte sur hôte' } });
  const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Ixodida', type: 'tique' } });
  const amb = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Amblyomma', type: 'tique', parentId: ordre.id } });
  await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'variegatum', type: 'tique', parentId: amb.id } });
  const rhi = await prisma.taxonomieSpecimen.create({ data: { niveau: 'genre', nom: 'Rhipicephalus', type: 'tique', parentId: ordre.id } });
  // Doublon réel du dictionnaire : microplus sous le sous-genre Boophilus ET
  // directement sous Rhipicephalus. Le rattachement direct doit gagner.
  const boo = await prisma.taxonomieSpecimen.create({ data: { niveau: 'sous_genre', nom: 'Boophilus', type: 'tique', parentId: rhi.id } });
  await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'microplus', type: 'tique', parentId: boo.id } });
  await prisma.taxonomieSpecimen.create({ data: { niveau: 'espece', nom: 'microplus', type: 'tique', parentId: rhi.id } });
  jeton = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const poster = (url, buffer, jt = jeton) =>
  request(app).post(`/api/v1/import/tiques${url}`).set('Authorization', `Bearer ${jt}`)
    .attach('file', buffer, 'tiques.xlsx');

// ---------------------------------------------------------------------------
describe('Aperçu', () => {
  it('reconnaît le format de l\'équipe et déduit une mission par campagne', async () => {
    const r = await poster('/validate', await fichier(JEU));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 5, valid: 5, erreurs: 0 });
    expect(r.body.colonnes.ignorees).toEqual([]);
    expect(r.body.campagnes.map((c) => c.ordreMission).sort())
      .toEqual(['AFRICAM-MENABE-2024-09', 'AFRICAM-MENABE-2025-05']);
    // Rien n'est écrit par l'aperçu.
    expect(await prisma.tique.count()).toBe(0);
    expect(await prisma.mission.count()).toBe(0);
  });

  it('refuse un fichier sans colonne obligatoire, en la nommant', async () => {
    const r = await poster('/validate', await fichier([{}], ENTETE.filter((h) => h !== 'ID stock')));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/ID_STOCK/);
  });

  it('signale une longitude recopiée sur plusieurs fokontany', async () => {
    const lignes = ['A', 'B', 'C'].map((f, i) => ({
      stock: `TAR ${10 + i}`, hote: `M${i}`, fkt: `Fokontany ${f}`, lon: 47.720953, lat: -21.1 - i / 10,
    }));
    const r = await poster('/validate', await fichier(lignes));
    expect(r.body.valid).toBe(3);
    const msg = r.body.logs.find((l) => l.code === 'LONGITUDE_SUSPECTE');
    expect(msg.raison).toMatch(/47\.720953 identique sur 3 fokontany/);
  });

  it('refuse les lignes fautives et produit le fichier à corriger', async () => {
    const lignes = [
      { stock: 'TAR 1' },
      { stock: 'TAR 1', hote: 'MR592' },                         // doublon de tube
      { stock: 'TAR 3', hote: 'MR593', sp: 'Ixodes inconnus' },  // genre absent
      { stock: 'TAR 4', hote: 'MR594', date: null },             // date manquante
      { stock: 'TAR 5', hote: 'MR591', date: new Date(Date.UTC(2024, 8, 1)) }, // même hôte, autre date
    ];
    const buffer = await fichier(lignes);
    const r = await poster('/validate', buffer);
    // 5 et non 4 : l'hôte incohérent marque SES DEUX lignes, dont le 1er TAR 1.
    expect(r.body.erreurs).toBe(5);
    expect(r.body.resume).toMatchObject({ TAXONOMIE_INTROUVABLE: 1, DATE_MANQUANTE: 1, HOTE_INCOHERENT: 2 });
    expect(r.body.logs.some((l) => l.code === 'DOUBLON')).toBe(true);

    const f = await poster('/lignes-a-corriger', buffer).buffer(true)
      .parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(f.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(f.body);
    const ws = wb.worksheets[0];
    const entete = ws.getRow(1).values.slice(1);
    expect(entete).toContain('PROBLEMES');
    const lignesRestantes = [];
    ws.eachRow((row, rn) => { if (rn > 1) lignesRestantes.push(row.getCell(11).value); });
    expect(lignesRestantes).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
describe('Import', () => {
  it('crée la hiérarchie complète et enregistre les tubes nettoyés', async () => {
    const r = await poster('', await fichier(JEU));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ imported: 5, skipped: 0 });
    expect(r.body.crees.missions).toHaveLength(2);
    expect(r.body.crees.hotes).toBe(4);
    expect(r.body.fichierACorriger).toBeNull();

    // Première identification de chaque tique importée (2026-12-10).
    const dets = await prisma.determinationSpecimen.findMany({ where: { specimenType: 'tique' } });
    expect(dets).toHaveLength((await prisma.tique.findMany({ select: { taxonomieId: true } })).filter((x) => x.taxonomieId).length);
    expect(dets.length).toBeGreaterThan(0);
    expect(dets.every((d) => d.origine === 'import' && d.saisiParId && d.taxonLibelle)).toBe(true);

    const missions = await prisma.mission.findMany({ orderBy: { dateDebut: 'asc' }, select: { ordreMission: true, dateDebut: true, dateFin: true } });
    expect(missions.map((m) => m.ordreMission)).toEqual(['AFRICAM-MENABE-2024-09', 'AFRICAM-MENABE-2025-05']);
    expect(missions[0].dateDebut.toISOString().slice(0, 10)).toBe('2024-09-20');
    expect(missions[0].dateFin.toISOString().slice(0, 10)).toBe('2024-09-27');

    const loc = await prisma.localite.findFirst({ where: { nom: 'Marovoay' } });
    expect(loc).toMatchObject({ region: 'Menabe', district: 'Morondava', commune: 'Bemanonga', fokontany: 'Marovoay' });
    expect(loc.latitude).toBeCloseTo(-20.3131529, 6);

    const methodes = await prisma.methodeCollecte.findMany({ include: { typeMethode: true } });
    expect(new Set(methodes.map((m) => m.typeMethode.code))).toEqual(new Set(['PRISE-HOTE']));

    const t1 = await prisma.tique.findFirst({ where: { idTerrain: 'TAR 1' }, include: { hote: { include: { taxonomieHote: true } }, container: true } });
    expect(t1).toMatchObject({ sexe: 'M', stade: 'A', gorge: 'N', nombre: 1, notes: 'Statut en collection : Corps entier' });
    expect(t1.hote.idTerrain).toBe('MR591');
    expect(t1.hote.taxonomieHote.nom).toBe('Hôte non identifié');
    expect(t1.container.code).toBe('AFRICAM-BOITE-1');

    const t2 = await prisma.tique.findFirst({ where: { idTerrain: 'TAR 2' }, include: { taxonomie: { include: { parent: true } } } });
    expect(t2).toMatchObject({ sexe: 'inconnu', stade: 'N', gorge: 'G', nombre: 3 });
    expect(t2.notes).toBe('Statut en collection : ARN extrait — Analyzed with the fluidigm');
    expect(t2.taxonomie.parent.nom).toBe('Rhipicephalus'); // rattachement direct préféré

    expect(await prisma.tique.findFirst({ where: { idTerrain: 'TAR 96 BIS' } })).not.toBeNull();
    // Même hôte pour TAR 1 et TAR 2 : un seul hôte créé.
    expect(await prisma.hote.count({ where: { idTerrain: 'MR591' } })).toBe(1);
    // La boîte 1 sert aux deux campagnes : une seule boîte.
    expect(await prisma.container.count({ where: { code: 'AFRICAM-BOITE-1' } })).toBe(1);

    const audit = await prisma.auditLog.findMany({ where: { entity: 'ImportTiques' } });
    expect(audit).toHaveLength(2);
  });

  it('refuse le ré-import du même fichier, puis les tubes déjà en base', async () => {
    const buffer = await fichier(JEU);
    expect((await poster('', buffer)).status).toBe(201);

    const encore = await poster('', buffer);
    expect(encore.status).toBe(409);
    expect(encore.body.dejaImporte).toBeTruthy();

    // Même contenu, fichier différent (une ligne en plus) : les tubes existants sont refusés.
    const r = await poster('/validate', await fichier([...JEU, { stock: 'TAR 999', hote: 'MR999' }]));
    expect(r.body.valid).toBe(1);
    expect(r.body.resume.DEJA_EN_BASE).toBe(5);
  });

  it('importe les lignes valides et joint le fichier à corriger', async () => {
    const r = await poster('', await fichier([{ stock: 'TAR 1' }, { stock: 'TAR 2', hote: 'MR700', sp: 'Ixodes inconnus' }]));
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ imported: 1, skipped: 1 });
    expect(r.body.fichierACorriger).toMatchObject({ lignes: 1, nom: 'tiques_a_corriger.xlsx' });
  });

  it('exige le droit « tique »', async () => {
    await prisma.user.create({ data: {
      nom: 'Sans', prenom: 'Tique', email: 'moustique@test.local', role: 'technicien', actif: true,
      passwordHash: await bcrypt.hash(MDP_TEST, 10), specimensAutorises: ['moustique'],
    } });
    const jt = await connecter('moustique@test.local');
    expect((await poster('/validate', await fichier(JEU), jt)).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
describe('Modèle Excel', () => {
  it('le modèle téléchargé se réimporte tel quel', async () => {
    const t = await request(app).get('/api/v1/import/template/tiques').set('Authorization', `Bearer ${jeton}`)
      .buffer(true).parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    expect(t.status).toBe(200);
    // Les exemples portent une espèce d'hôte absente du dictionnaire de test :
    // avertissement seulement.
    const r = await poster('/validate', t.body);
    expect(r.body).toMatchObject({ total: 2, valid: 2, erreurs: 0 });
    expect(r.body.colonnes.ignorees).toEqual([]);
  });
});
