// backend/src/controllers/importTiques.controller.js
//
// Routes HTTP de l'import Excel des tiques (2026-12-02). La logique vit dans
// services/importTiques.js ; ici : réponses, fichier « à corriger », modèle.

const ExcelJS  = require('exceljs');
const prisma   = require('../config/prisma');
const AppError = require('../utils/AppError');
const { reduireAuxLignesACorriger, nomFichierACorriger } = require('../utils/importLignesACorriger');
const service  = require('../services/importTiques');
const {
  peutForcerReimport, ajouterListesDeChoix, MAX_OCTETS_FICHIER_A_CORRIGER,
} = require('./import.controller').__partage;

const TYPE_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const enTeteTelechargement = (nom) =>
  `attachment; filename="${nom.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`;

// POST /api/v1/import/tiques/validate — aperçu, aucune écriture
const validateTiques = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { refus, rapport } = await service.analyser(req);
  if (refus) return res.status(400).json(refus);
  return res.json(rapport);
};

// POST /api/v1/import/tiques[?force=true]
const importTiques = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const force = req.query.force === 'true';
  if (force && !peutForcerReimport(req.user)) {
    throw AppError.forbidden('Forcer le ré-import d\'un fichier est réservé aux superviseurs et administrateurs.');
  }

  const { statut, corps, analyse } = await service.importer(req, { force });
  if (statut !== 201) return res.status(statut).json(corps);

  // Lignes refusées : le fichier à corriger est joint au résultat, comme pour
  // les moustiques, pour ne pas avoir à redéposer le fichier.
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

// POST /api/v1/import/tiques/lignes-a-corriger
const exporterLignesACorrigerTiques = async (req, res) => {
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
// En-têtes au format des fichiers de l'équipe (« Tick species », « ID stock »…)
// pour que leurs fichiers existants et le modèle soient interchangeables.
const TEMPLATE_COLUMNS = [
  { header: 'Projet',                   width: 14, requis: true,  note: 'Code ou nom du projet (ex. AFRICAM).' },
  { header: 'Date of collection',       width: 16, requis: true,  note: 'Date de collecte. Une mission est créée par campagne : même projet, même région, dates à moins de 20 jours d\'écart.' },
  { header: 'Region',                   width: 14, requis: false, note: 'Région administrative.' },
  { header: 'District',                 width: 16, requis: false, note: '' },
  { header: 'Commune',                  width: 16, requis: false, note: '' },
  { header: 'Fokontany',                width: 18, requis: true,  note: 'Lieu de collecte : une localité par fokontany et par mission.' },
  { header: 'Longitude',                width: 13, requis: false, note: 'Degrés décimaux (ex. 44.3665). Virgule ou point acceptés.' },
  { header: 'Latitude',                 width: 13, requis: false, note: 'Degrés décimaux, négatif au sud (ex. -20.3131).' },
  { header: 'Altitude',                 width: 10, requis: false, note: 'En mètres. NA accepté.' },
  { header: 'ID host',                  width: 12, requis: false, note: 'Identifiant de l\'hôte, unique : un hôte = une capture.' },
  { header: 'Host species',             width: 20, requis: false, note: 'Espèce de l\'hôte (nom latin ou commun). Vide : hôte enregistré « non identifié ».' },
  { header: 'ID stock',                 width: 12, requis: true,  note: 'Identifiant du tube, unique dans le projet (ex. TAR 12).' },
  { header: 'Box number',               width: 11, requis: false, note: 'Numéro de boîte de stockage (ex. 8) ou code de boîte.' },
  { header: 'Position',                 width: 10, requis: false, note: 'Position du tube dans la boîte (facultatif).' },
  { header: 'Number in stock',          width: 10, requis: false, note: 'Nombre de tiques dans le tube (1 par défaut).' },
  { header: 'Tick species',             width: 26, requis: true,  note: 'Genre et espèce (ex. Amblyomma variegatum).' },
  { header: 'Tick stage',               width: 11, requis: false, note: 'Adult, Nymph ou Larvae.' },
  { header: 'Tick sex',                 width: 9,  requis: false, note: 'M, F, ou NA pour les nymphes et larves.' },
  { header: 'Blood feeding',            width: 14, requis: false, note: 'Non-engorged (à jeun), Partially engorged ou Engorged. Vide : non renseigné.' },
  { header: 'Status in the collection', width: 18, requis: false, note: 'Whole body ou RNA.' },
  { header: 'Comment',                  width: 30, requis: false, note: '' },
];

const LISTES_TEMPLATE = {
  'Tick stage':               ['Adult', 'Nymph', 'Larvae'],
  'Tick sex':                 ['M', 'F', 'NA'],
  'Blood feeding':            ['Non-engorged', 'Partially engorged', 'Engorged'],
  'Status in the collection': ['Whole body', 'RNA'],
};

const EXEMPLES = [
  ['AFRICAM', '2024-09-27', 'Menabe', 'Morondava', 'Bemanonga', 'Marovoay', 44.3665257, -20.3131529, 'NA',
    'MR591', 'Bos indicus', 'TAR 1', 1, '', 1, 'Amblyomma variegatum', 'Adult', 'M', 'Non-engorged', 'Whole body', ''],
  ['AFRICAM', '2024-09-27', 'Menabe', 'Morondava', 'Bemanonga', 'Marovoay', 44.3665257, -20.3131529, 'NA',
    'MR591', 'Bos indicus', 'TAR 2', 1, '', 3, 'Rhipicephalus microplus', 'Nymph', 'NA', 'Engorged', 'RNA', 'Analyzed with the fluidigm'],
];

// GET /api/v1/import/template/tiques
const getTemplateTiques = async (req, res) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SpécimenManager — Institut Pasteur Madagascar';
  wb.created = new Date();
  const ws = wb.addWorksheet('Import Tiques');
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

  // Liste des espèces de tiques du dictionnaire (repli : pas de liste).
  let especes = [];
  try {
    const rows = await prisma.taxonomieSpecimen.findMany({
      where: { niveau: 'espece', actif: true, type: 'tique', parent: { niveau: 'genre' } },
      select: { nom: true, parent: { select: { nom: true } } },
    });
    especes = [...new Set(rows.map((r) => `${r.parent.nom} ${r.nom}`))].sort((a, b) => a.localeCompare(b));
  } catch { /* le modèle reste téléchargeable */ }

  ajouterListesDeChoix(wb, ws, TEMPLATE_COLUMNS, { ...LISTES_TEMPLATE, ...(especes.length ? { 'Tick species': especes } : {}) });

  res.setHeader('Content-Type', TYPE_XLSX);
  res.setHeader('Content-Disposition', 'attachment; filename="template_import_tiques.xlsx"');
  await wb.xlsx.write(res);
  res.end();
};

module.exports = {
  validateTiques, importTiques, exporterLignesACorrigerTiques, getTemplateTiques,
  TEMPLATE_COLUMNS, LISTES_TEMPLATE,
};
