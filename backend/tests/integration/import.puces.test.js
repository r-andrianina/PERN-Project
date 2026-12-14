// Import des rongeurs et de leurs puces (2026-12-09).
//
// Le fichier de test reprend la forme du fichier réel de l'équipe peste
// (INVESTIGATION_PESTE_AMBALAVAO_2026) : en-têtes à points (« ID.mamm »,
// « Sigle.hameau »), coordonnées en texte, patte « 35+2 », codes de
// dissection, rongeurs sans puces, comptage labo à 0 pour les puces en BHI.

const ExcelJS = require('exceljs');
const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

const ENTETE = ['ID.mamm', 'Région', 'District', 'Commune', 'Fokontany', 'Hameau', 'Sigle.hameau', 'date.dissection',
  'Methode.cap', 'Type.appat', 'Endroit.piege', 'Localisation.piege', 'Latitude', 'Longitude', 'Altitude',
  'Hote', 'Sexe.rat', 'Poids', 'Tete.corps', 'Queue', 'Oreille', 'Patte.postérieur', 'Dissection', 'nuité',
  'Nb.puces.terrain', 'Nb.puces.labo', 'Projet', 'Missionnaire', 'Observations', 'conserv.puces'];

const LIGNE = {
  id: 'TNK1', region: 'HAUTE MATSIATRA', district: 'AMBALAVAO', commune: 'VOHITSARA', fkt: 'Tananarivokely',
  hameau: 'Ambalasoa', sigle: 'ABS', date: new Date(Date.UTC(2026, 9, 29)), piege: 'BTS', appat: 'Poisson Sec/Oignon',
  endroit: 'Interieur', loc: 'M01', lat: '-22.168334', lon: '46.80954', alt: '1207.518188',
  hote: 'Rattus rattus', sexe: 'M', poids: 90, tc: 154, queue: 184, oreille: 21, patte: '35+2',
  dissection: 'EX/T:30+10/VS-', nuit: 'N1', terrain: 0, labo: 0, projet: 'investigation',
  missionnaire: 'Berthin/Rico', obs: null, conserv: null,
};

async function fichier(lignes, entete = ENTETE) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Feuil1');
  ws.addRow(entete);
  for (const brute of lignes) {
    const l = { ...LIGNE, ...brute };
    ws.addRow([l.id, l.region, l.district, l.commune, l.fkt, l.hameau, l.sigle, l.date, l.piege, l.appat,
      l.endroit, l.loc, l.lat, l.lon, l.alt, l.hote, l.sexe, l.poids, l.tc, l.queue, l.oreille, l.patte,
      l.dissection, l.nuit, l.terrain, l.labo, l.projet, l.missionnaire, l.obs, l.conserv]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// 4 rongeurs, 2 hameaux, 2 nuits ; 2 porteurs (BHI avec labo à 0, BOCAL).
const JEU = [
  { id: 'TNK1', terrain: 3, labo: 0, conserv: 'BHI' },
  { id: 'TNK2', piege: 'SH', loc: 'E05', endroit: 'Exterieur', hote: 'Mus musculus', sexe: 'F', poids: 10,
    patte: '16+1', dissection: 'M+/V+/L-/C--', obs: 'MDP' },
  { id: 'TNK3', hameau: 'Anarabe', sigle: 'ARB', loc: 'M03', date: new Date(Date.UTC(2026, 9, 30)), nuit: 'N2',
    lat: '-22.163137', lon: '46.811167', terrain: 0, labo: 5, conserv: 'BOCAL' },
  { id: 'TNK4', hameau: 'Anarabe', sigle: 'ARB', loc: 'M03', date: new Date(Date.UTC(2026, 9, 30)), nuit: 'N2',
    lat: '-22.163137', lon: '46.811167' },
];

let jeton;

async function trouverOuCreerHote(niveau, nom, parentId = null) {
  // Unicité globale (niveau, nom) : un nœud déjà là (ex. créé par migration) est repris.
  return await prisma.taxonomieHote.findFirst({ where: { niveau, nom } })
    ?? prisma.taxonomieHote.create({ data: { niveau, nom, parentId } });
}

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  await prisma.typeMethodeCollecte.createMany({ data: [
    { code: 'PIEGE-RG', nom: 'Piège à rongeurs', nocturne: true },
    { code: 'BTS', nom: 'Piège BTS', nocturne: true },
    { code: 'SHERMAN', nom: 'Piège Sherman', nocturne: true },
  ] });
  await prisma.solutionConservation.createMany({ data: [{ nom: 'BHI' }, { nom: 'Bocal' }] });
  await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Siphonaptera', type: 'puce' } });
  // Le dictionnaire des hôtes n'est pas vidé entre les tests : on le complète.
  const muridae = await trouverOuCreerHote('famille', 'Muridae');
  const rattus = await trouverOuCreerHote('genre', 'Rattus', muridae.id);
  await trouverOuCreerHote('espece', 'rattus', rattus.id);
  const mus = await trouverOuCreerHote('genre', 'Mus', muridae.id);
  await trouverOuCreerHote('espece', 'musculus', mus.id);
  await prisma.personnel.create({ data: { nom: 'Rico Andriniaina RANDRENJARISON' } });
  jeton = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const poster = (url, buffer) =>
  request(app).post(`/api/v1/import/puces${url}`).set('Authorization', `Bearer ${jeton}`)
    .attach('file', buffer, 'rongeurs.xlsx');

describe('Aperçu', () => {
  it('reconnaît le format de l\'équipe peste, sans rien écrire', async () => {
    const r = await poster('/validate', await fichier(JEU));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: 4, valid: 4, erreurs: 0 });
    expect(r.body.colonnes.ignorees).toEqual([]);
    expect(r.body.puces).toEqual({ hotes: 4, porteurs: 2, total: 8 });
    expect(r.body.campagnes).toEqual([expect.objectContaining({
      ordreMission: 'INVESTIGATION-HAUTE_MATSIATRA-2026-10', hotes: 4, porteurs: 2, puces: 8,
    })]);
    // Berthin n'est pas au dictionnaire Personnel : signalé, pas bloquant.
    expect(r.body.logs.map((l) => l.code)).toContain('MISSIONNAIRE_INCONNU');
    expect(await prisma.hote.count()).toBe(0);
    expect(await prisma.mission.count()).toBe(0);
  });

  it('refuse un fichier sans identifiant de rongeur, en nommant la colonne', async () => {
    const r = await poster('/validate', await fichier([{}], ENTETE.filter((h) => h !== 'ID.mamm')));
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/ID_MAMM/);
  });

  it('refuse un rongeur en double et un sigle qui désigne deux hameaux', async () => {
    const r = await poster('/validate', await fichier([
      { id: 'TNK1' }, { id: 'TNK1' },
      { id: 'TNK5', hameau: 'Autre', sigle: 'ABS' },
    ]));
    expect(r.body.resume.DOUBLON).toBe(1);
    expect(r.body.resume.SIGLE_AMBIGU).toBeGreaterThan(0);
  });
});

describe('Import', () => {
  it('crée mission, hameaux, pièges, rongeurs mesurés et lots de puces', async () => {
    const r = await poster('', await fichier(JEU));
    expect(r.status).toBe(201);
    expect(r.body.crees).toMatchObject({ hotes: 4, lotsPuces: 2, puces: 8, agents: 1 });
    // Chaque lot reçoit sa première détermination : l'ordre Siphonaptera.
    const dets = await prisma.determinationSpecimen.findMany({ where: { specimenType: 'puce' } });
    expect(dets).toHaveLength(2);
    expect(dets.every((d) => d.origine === 'import' && d.taxonLibelle)).toBe(true);

    const mission = await prisma.mission.findUnique({
      where: { ordreMission: 'INVESTIGATION-HAUTE_MATSIATRA-2026-10' },
      include: { agents: { include: { personnel: true } } },
    });
    expect(mission.agents.map((a) => a.personnel.nom)).toEqual(['Rico Andriniaina RANDRENJARISON']);
    expect(mission.observations).toMatch(/Berthin/);

    const localites = await prisma.localite.findMany({ where: { missionId: mission.id }, orderBy: { code: 'asc' } });
    expect(localites.map((l) => [l.code, l.nom, l.fokontany])).toEqual([
      ['ABS', 'Ambalasoa', 'Tananarivokely'],
      ['ARB', 'Anarabe', 'Tananarivokely'],
    ]);

    // TNK3 et TNK4 : même piège, même nuit → une seule méthode.
    const methodes = await prisma.methodeCollecte.findMany({ include: { typeMethode: true }, orderBy: { id: 'asc' } });
    expect(methodes).toHaveLength(3);
    // Piège posé le soir, relevé le matin de la date de la fiche (2026-12-10 ;
    // avant, pose = relève).
    for (const m of methodes) {
      expect((m.dateReleve - m.datePose) / 86400000).toBe(1);
    }
    const tnk2 = await prisma.hote.findUnique({ where: { idTerrain: 'TNK2' }, include: { methode: { include: { typeMethode: true } }, taxonomieHote: true } });
    expect(tnk2.methode.typeMethode.code).toBe('SHERMAN');
    expect(tnk2.methode.interieurExterieur).toBe('exterieur');
    expect(tnk2.methode.notes).toMatch(/Piège E05/);
    expect(tnk2.methode.latitude).toBeCloseTo(-22.168334);
    expect(tnk2).toMatchObject({ sexe: 'F', poidsG: 10, pattePosterieure: '16+1', dissection: 'M+/V+/L-/C--', notes: 'MDP' });
    expect(tnk2.taxonomieHote.nom).toBe('musculus');

    const lots = await prisma.puce.findMany({ include: { hote: true, solution: true, taxonomie: true }, orderBy: { idTerrain: 'asc' } });
    expect(lots.map((p) => [p.idTerrain, p.hote.idTerrain, p.nombre, p.solution?.nom, p.taxonomie.nom])).toEqual([
      ['TNK1-P', 'TNK1', 3, 'BHI', 'Siphonaptera'],
      // Terrain à 0 : le comptage labo fait l'effectif.
      ['TNK3-P', 'TNK3', 5, 'Bocal', 'Siphonaptera'],
    ]);
    expect(lots[0].notes).toMatch(/comptage terrain 3 — comptage labo 0/);
  });

  it('refuse le même fichier une seconde fois', async () => {
    const buf = await fichier(JEU);
    expect((await poster('', buf)).status).toBe(201);
    const r = await poster('', buf);
    expect(r.status).toBe(409);
    expect(await prisma.hote.count()).toBe(4);
  });

  it('refuse un rongeur déjà en base (import d\'un autre fichier)', async () => {
    expect((await poster('', await fichier([{ id: 'TNK1' }]))).status).toBe(201);
    const r = await poster('/validate', await fichier([{ id: 'TNK1', obs: 'autre fichier' }]));
    expect(r.body.resume.DEJA_EN_BASE).toBe(1);
  });
});

describe('Suppression groupée des puces', () => {
  it('supprime les lots choisis et garde les rongeurs', async () => {
    expect((await poster('', await fichier(JEU))).status).toBe(201);
    const ids = (await prisma.puce.findMany({ select: { id: true } })).map((p) => p.id);
    const r = await request(app).delete('/api/v1/puces/bulk').set('Authorization', `Bearer ${jeton}`).send({ ids });
    expect(r.status).toBe(200);
    expect(r.body.deleted).toBe(2);
    expect(await prisma.puce.count()).toBe(0);
    expect(await prisma.hote.count()).toBe(4);
  });
});
