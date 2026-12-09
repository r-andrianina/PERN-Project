// backend/src/controllers/importPuces.controller.js
//
// Routes HTTP de l'import des rongeurs et de leurs puces (2026-12-09). La
// logique vit dans services/importPuces.js ; ici : réponses, fichier « à
// corriger », modèle Excel. Même déroulé que l'import des tiques.

const ExcelJS  = require('exceljs');
const prisma   = require('../config/prisma');
const AppError = require('../utils/AppError');
const { reduireAuxLignesACorriger, nomFichierACorriger } = require('../utils/importLignesACorriger');
const service  = require('../services/importPuces');
const {
  peutForcerReimport, ajouterListesDeChoix, MAX_OCTETS_FICHIER_A_CORRIGER,
} = require('./import.controller').__partage;

const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const enTeteTelechargement = (nom) =>
  `attachment; filename="${nom.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`;

// POST /api/v1/import/puces/validate — aperçu, aucune écriture
const validatePuces = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { refus, rapport } = await service.analyser(req);
  if (refus) return res.status(400).json(refus);
  return res.json(rapport);
};

// POST /api/v1/import/puces[?force=true]
const importPuces = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const force = req.query.force === 'true';
  if (force && !peutForcerReimport(req.user)) {
    throw AppError.forbidden('Forcer le ré-import d\'un fichier est réservé aux superviseurs et administrateurs.');
  }

  const { statut, corps, analyse } = await service.importer(req, { force });
  if (statut !== 201) return res.status(statut).json(corps);

  corps.fichierACorriger = null;
  if (analyse.collecteur.lignesEnErreur().length) {
    const n = reduireAuxLignesACorriger(analyse.ws, analyse.hMap, analyse.collecteur,
      service.colonnesPour(analyse.hMap.__position));
    const buffer = Buffer.from(await analyse.wb.xlsx.writeBuffer());
    if (buffer.length <= MAX_OCTETS_FICHIER_A_CORRIGER) {
      corps.fichierACorriger = { nom: nomFichierACorriger(req.file.originalname), lignes: n, base64: buffer.toString('base64') };
    }
  }
  return res.status(201).json(corps);
};

// POST /api/v1/import/puces/lignes-a-corriger
const exporterLignesACorrigerPuces = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { refus, collecteur, wb, ws, hMap } = await service.analyser(req);
  if (refus) return res.status(400).json(refus);
  if (!collecteur.lignesEnErreur().length) {
    return res.status(404).json({ error: 'Aucune ligne refusée dans ce fichier : rien à corriger.' });
  }
  reduireAuxLignesACorriger(ws, hMap, collecteur, service.colonnesPour(hMap.__position));
  const nom = nomFichierACorriger(req.file.originalname);
  res.setHeader('Content-Type', TYPE_XLSX);
  res.setHeader('Content-Disposition', enTeteTelechargement(nom));
  await wb.xlsx.write(res);
  res.end();
};

// ── Modèle Excel ──────────────────────────────────────────────────────
// En-têtes des fiches de l'équipe peste (« ID.mamm », « Sigle.hameau »…) : un
// fichier de terrain existant et le modèle sont interchangeables.
const TEMPLATE_COLUMNS = [
  { header: 'ID.mamm',            width: 10, requis: true,  note: 'Identifiant du rongeur, unique dans toute l\'application (ex. TNK1).' },
  { header: 'Projet',             width: 14, requis: true,  note: 'Code ou nom du projet.' },
  { header: 'Région',             width: 16, requis: false, note: '' },
  { header: 'District',           width: 14, requis: false, note: '' },
  { header: 'Commune',            width: 14, requis: false, note: '' },
  { header: 'Fokontany',          width: 16, requis: true,  note: '' },
  { header: 'Hameau',             width: 18, requis: false, note: 'Une localité par hameau et par mission.' },
  { header: 'Sigle.hameau',       width: 10, requis: false, note: 'Code court du hameau (ex. ABS) : devient le code de la localité.' },
  { header: 'date.dissection',    width: 14, requis: true,  note: 'Date de collecte du rongeur et de ses puces. Une mission est créée par campagne (dates à moins de 20 jours).' },
  { header: 'nuité',              width: 8,  requis: false, note: 'N1, N2, N3…' },
  { header: 'Methode.cap',        width: 10, requis: false, note: 'BTS ou SH (Sherman). Autre valeur : « Piège à rongeurs ».' },
  { header: 'Type.appat',         width: 16, requis: false, note: '' },
  { header: 'Endroit.piege',      width: 12, requis: false, note: 'Intérieur ou Extérieur.' },
  { header: 'Localisation.piege', width: 12, requis: false, note: 'Emplacement du piège (ex. M01, E05) : une méthode par piège et par nuit.' },
  { header: 'Latitude',           width: 12, requis: false, note: 'Degrés décimaux, négatif au sud.' },
  { header: 'Longitude',          width: 12, requis: false, note: 'Degrés décimaux.' },
  { header: 'Altitude',           width: 10, requis: false, note: 'En mètres.' },
  { header: 'Hote',               width: 18, requis: false, note: 'Espèce du rongeur (ex. Rattus rattus). Vide : « non identifié ».' },
  { header: 'Sexe.rat',           width: 8,  requis: false, note: 'M ou F.' },
  { header: 'Poids',              width: 8,  requis: false, note: 'En grammes.' },
  { header: 'Tete.corps',         width: 9,  requis: false, note: 'En millimètres.' },
  { header: 'Queue',              width: 8,  requis: false, note: 'En millimètres.' },
  { header: 'Oreille',            width: 8,  requis: false, note: 'En millimètres.' },
  { header: 'Patte.postérieur',   width: 10, requis: false, note: 'Pied + griffe, ex. 35+2.' },
  { header: 'Dissection',         width: 18, requis: false, note: 'Code de dissection, gardé tel quel (ex. EX/T:30+10/VS-, M+/V+/L-/C--).' },
  { header: 'Nb.puces.terrain',   width: 10, requis: false, note: 'Puces comptées sur le terrain. Fait foi pour l\'effectif du lot.' },
  { header: 'Nb.puces.labo',      width: 10, requis: false, note: 'Puces comptées au labo (sert d\'effectif si le terrain est vide ou à 0).' },
  { header: 'conserv.puces',      width: 10, requis: false, note: 'BHI ou BOCAL.' },
  { header: 'Missionnaire',       width: 26, requis: false, note: 'Noms séparés par « / » : reliés au dictionnaire Personnel quand ils y sont.' },
  { header: 'Observations',       width: 24, requis: false, note: '' },
];

const LISTES_TEMPLATE = {
  'Methode.cap':   ['BTS', 'SH'],
  'Endroit.piege': ['Interieur', 'Exterieur'],
  'Sexe.rat':      ['M', 'F'],
  'conserv.puces': ['BHI', 'BOCAL'],
  'nuité':         ['N1', 'N2', 'N3', 'N4', 'N5'],
};

const EXEMPLES = [
  ['TNK1', 'PESTE', 'HAUTE MATSIATRA', 'AMBALAVAO', 'VOHITSARA', 'Tananarivokely', 'Ambalasoa', 'ABS', '2026-10-29', 'N1',
    'BTS', 'Poisson Sec/Oignon', 'Interieur', 'M01', -22.168334, 46.80954, 1207.5,
    'Rattus rattus', 'M', 90, 154, 184, 21, '35+2', 'EX/T:30+10/VS-', 3, 0, 'BHI', 'Berthin/Lanto', ''],
  ['TNK2', 'PESTE', 'HAUTE MATSIATRA', 'AMBALAVAO', 'VOHITSARA', 'Tananarivokely', 'Ambalasoa', 'ABS', '2026-10-29', 'N1',
    'SH', 'Poisson Sec/Oignon', 'Exterieur', 'E05', -22.16797, 46.80932, 1203,
    'Mus musculus', 'F', 10, 73, 69, 12, '16+1', 'M+/V+/L-/C--', 0, 0, '', 'Berthin/Lanto', 'MDP'],
];

// GET /api/v1/import/template/puces
const getTemplatePuces = async (req, res) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SpécimenManager — Institut Pasteur Madagascar';
  wb.created = new Date();
  const ws = wb.addWorksheet('Rongeurs et puces');
  ws.columns = TEMPLATE_COLUMNS.map(({ header, width }) => ({ header, width }));

  const entete = ws.getRow(1);
  entete.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  entete.alignment = { horizontal: 'center', vertical: 'middle' };
  entete.height = 22;
  TEMPLATE_COLUMNS.forEach((c, i) => {
    const cell = entete.getCell(i + 1);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.requis ? 'FF13704F' : 'FF1D9E75' } };
    const aide = [c.note, c.requis ? '(colonne obligatoire)' : ''].filter(Boolean).join('\n\n');
    if (aide) cell.note = { texts: [{ font: { size: 10, name: 'Calibri' }, text: aide }], margins: { insetmode: 'auto' } };
  });
  EXEMPLES.forEach((e) => ws.addRow(e));
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  // Espèces d'hôtes du dictionnaire (repli : pas de liste).
  let hotes = [];
  try {
    const rows = await prisma.taxonomieHote.findMany({
      where: { niveau: 'espece', actif: true, parent: { niveau: 'genre' } },
      select: { nom: true, parent: { select: { nom: true } } },
    });
    hotes = [...new Set(rows.map((r) => `${r.parent.nom} ${r.nom}`))].sort((a, b) => a.localeCompare(b));
  } catch { /* le modèle reste téléchargeable */ }

  ajouterListesDeChoix(wb, ws, TEMPLATE_COLUMNS, { ...LISTES_TEMPLATE, ...(hotes.length ? { Hote: hotes } : {}) });

  res.setHeader('Content-Type', TYPE_XLSX);
  res.setHeader('Content-Disposition', 'attachment; filename="template_import_rongeurs_puces.xlsx"');
  await wb.xlsx.write(res);
  res.end();
};

module.exports = {
  validatePuces, importPuces, exporterLignesACorrigerPuces, getTemplatePuces,
  TEMPLATE_COLUMNS, LISTES_TEMPLATE,
};
