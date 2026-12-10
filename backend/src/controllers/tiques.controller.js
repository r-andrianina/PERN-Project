// backend/src/controllers/tiques.controller.js
// CRUD factorisé via specimenFactory/specimenControllerFactory (voir ces
// fichiers pour le socle partagé avec moustiques/puces/autres-spécimens) +
// Import/Export Excel, propres à ce type (avec hôte associé).
// Conforme CDC : taxonomie obligatoire (FK).

const prisma  = require('../config/prisma');
const ExcelJS = require('exceljs');
const fs      = require('fs');
const { resolveSpecimenTaxonomyIdCached, decomposeTaxon } = require('../utils/taxonomyResolve');
const { includeWithHote } = require('../utils/specimenSearch');
const { generateMany } = require('../utils/idTerrain');
const { fixerDateMethodeImport } = require('../utils/nuitPiege');
const { refsReason } = require('../utils/specimenRefs');
const { BLOOD_MEAL, normalizeKey } = require('../utils/importMappings');
const { GORGEMENT_TIQUE } = require('../schemas/specimens.schema');

// Gorgement d'une tique : la table commune aux moustiques, plus « partiellement
// gorgée ». Gravide / semi-gravide, sans objet ici, retombent sur « non renseigné ».
const GORGE_PARTIEL = { PG: 'PG', PARTIEL: 'PG', PARTIELLEMENT_GORGE: 'PG', PARTIELLEMENT_GORGEE: 'PG', 'PARTIELLEMENT_GORGÉ': 'PG', 'PARTIELLEMENT_GORGÉE': 'PG', PARTIALLY_ENGORGED: 'PG' };
const gorgeTique = (brut) => {
  const k = normalizeKey(brut);
  const v = GORGE_PARTIEL[k] ?? BLOOD_MEAL[k];
  return GORGEMENT_TIQUE.includes(v) ? v : 'NC';
};
const { getAccessibleProjetIds, canBypass, projetScopeWhere, assertProjetAccessible } = require('../utils/access');
const { chargerClasseurUtilisateur, premiereFeuille, assertVolumeTraitable } = require('../utils/excelGuards');
const { createSpecimenService }    = require('../services/specimenFactory');
const { createSpecimenController } = require('./specimenControllerFactory');

const includeBase = {
  methode: {
    select: {
      id: true, numero: true,
      typeMethode: { select: { id: true, code: true, nom: true } },
      localite: {
        select: {
          id: true, nom: true, fokontany: true, region: true, district: true, commune: true,
          mission: { select: { id: true, ordreMission: true, projetId: true, projet: { select: { code: true, nom: true } } } },
        },
      },
    },
  },
  hote:      { include: { taxonomieHote: { select: { nom: true, niveau: true } } } },
  taxonomie:    { include: { parent: { include: { parent: { include: { parent: { include: { parent: true } } } } } } } },
  solution:  { select: { id: true, nom: true } },
  container: { select: { id: true, code: true, type: true } },
};

const service = createSpecimenService({
  model: 'tique',
  entityLabel: 'Tique',
  labelLower: 'tique',
  refsKey: 'tique',
  includeBase,
  searchClauses: (search) => [
    { taxonomie: { nom: { contains: search, mode: 'insensitive' } } },
    { taxonomie: { parent: { nom: { contains: search, mode: 'insensitive' } } } },
    { idTerrain: { contains: search, mode: 'insensitive' } },
    { notes:     { contains: search, mode: 'insensitive' } },
  ],
  taxonomieRequired: true,
  taxoType: 'tique',
  hasHoteId: true,
  hasTypeSpecimen: false,
  splitContainerTypes: ['BOITE'],
  // Une tique se conserve en tube, rangé en boîte — jamais en plaque à puits.
  containerTypes: ['BOITE'],
  extraFields: ['gorge', 'partieCorpsHote'],
  deleteBlockedMessage: (refs) =>
    `Suppression impossible : cette tique est référencée par ${refsReason(refs)}. Détachez-la du laboratoire / du pool avant de la supprimer.`,
});

const {
  list: listTiques, getOne: getTique, mouvements: mouvementsTique, determinations: determinationsTique, create: createTique,
  update: updateTique, remove: deleteTique, removeMany: bulkDeleteTiques,
} = createSpecimenController(service, {
  entityLabel: 'Tique',
  itemsKey: 'tiques',
  itemKey: 'tique',
  messages: {
    created: 'Tique enregistrée', updated: 'Tique mise à jour', deleted: 'Tique supprimée',
    bulkDeleted: (n, epargnees) => `${n} tique(s) supprimée(s)${epargnees ? ` — ${epargnees} conservée(s) car référencée(s) en laboratoire ou dans un pool` : ''}`,
  },
});

// Excel : col1=Genre, col2=Espèce, col3=Nombre, col4=Sexe, col5=Stade,
//         col6=StatutSanguin(N/G/Gr/SGr/NC ou Oui/Non), col7=PartieCorpsHôte,
//         col8=Contenant, col9=PositionPlaque, col10=DateCollecte, col11=Notes
const importExcel = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { methodeId } = req.body;
  if (!methodeId) return res.status(400).json({ error: 'methodeId obligatoire' });

  const methode = await prisma.methodeCollecte.findUnique({
    where: { id: parseInt(methodeId) },
    include: { localite: { select: { mission: { select: { projetId: true } } } } },
  });
  if (!methode) return res.status(404).json({ error: 'Méthode introuvable' });
  if (req.user && !canBypass(req.user.role)) {
    const ids = await getAccessibleProjetIds(req.user.id, req.user.role);
    assertProjetAccessible(methode.localite.mission.projetId, ids);
  }

  // Mêmes garde-fous que /api/v1/import (signature du contenu, plafond de
  // décompression, plafond de lignes, parsing encapsulé) : ce second chemin
  // d'import chargeait le classeur sans le moindre contrôle — un fichier corrompu
  // ou un binaire renommé y produisait une 500 opaque.
  const workbook  = await chargerClasseurUtilisateur(req.file.buffer);
  const worksheet = premiereFeuille(workbook);
  assertVolumeTraitable(worksheet);

  const results = { success: 0, errors: [] };
  const dataRows = [];
  const taxoCache = new Map(); // évite de re-résoudre le même (genre, espèce) à chaque ligne

  const rows = [];
  worksheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    rows.push({ row, rowNumber });
  });

  for (const { row, rowNumber } of rows) {
    const genre  = row.getCell(1).value?.toString().trim() || null;
    const espece = row.getCell(2).value?.toString().trim() || null;
    if (!genre) { results.errors.push({ ligne: rowNumber, erreur: 'Genre manquant' }); continue; }
    const taxonomieId = await resolveSpecimenTaxonomyIdCached(taxoCache, { type: 'tique', genre, espece });
    if (!taxonomieId) {
      results.errors.push({ ligne: rowNumber, erreur: `Taxonomie "${genre}${espece ? ' '+espece : ''}" introuvable` });
      continue;
    }

    const sexe          = row.getCell(4).value?.toString().trim() || 'inconnu';
    const stade         = row.getCell(5).value?.toString().trim() || null;
    const rawGorge      = row.getCell(6).value?.toString().trim() || '';
    const gorge         = rawGorge ? gorgeTique(rawGorge) : 'NC';
    const partieCorpsHote = row.getCell(7).value?.toString().trim() || null;
    const dateRaw       = row.getCell(8).value;
    const notes         = row.getCell(9).value?.toString().trim() || null;

    // Une methode = une nuit-piege (2026-09-16) : tous les specimens importes
    // sur une methode partagent son matin de releve. La colonne date du fichier
    // n'est plus lue pour dater le specimen — c'est elle qui, en se desynchronisant
    // de la methode, avait produit des specimens dates d'un an avant leur piege.
    // Repli sur la colonne uniquement si la methode n'a pas de date de releve.
    let dateCollecte = methode.dateReleve ?? null;
    if (!dateCollecte && dateRaw) {
      const parsed = new Date(dateRaw);
      if (!isNaN(parsed.getTime())) dateCollecte = parsed;
    }

    dataRows.push({
      methodeId:   parseInt(methodeId),
      // Périmètre d unicité de idTerrain (cf. @@unique([localiteId, idTerrain]))
      localiteId:  methode.localiteId,
      taxonomieId,
      nombre:      parseInt(row.getCell(3).value) || 1,
      sexe:        ['M', 'F', 'inconnu'].includes(sexe) ? sexe : 'inconnu',
      stade, gorge, partieCorpsHote,
      dateCollecte, notes,
    });
  }

  // Méthode encore sans date : le fichier la fixe s'il ne porte qu'une date
  // (refus sinon) — cf. utils/nuitPiege.js. Avant les identifiants (mois de pose).
  await fixerDateMethodeImport(prisma, parseInt(methodeId), dataRows);

  if (dataRows.length > 0) {
    const idsTerrain = await generateMany(parseInt(methodeId), dataRows.length);
    dataRows.forEach((d, i) => { d.idTerrain = idsTerrain[i]; });
    const created = await prisma.tique.createMany({ data: dataRows });
    results.success = created.count;
  }
  if (req.file.path) try { fs.unlinkSync(req.file.path); } catch {}

  return res.status(201).json({
    message: `Import terminé — ${results.success} tique(s)`,
    success: results.success,
    errors:  results.errors,
  });
};

const exportExcel = async (req, res) => {
  const { missionId, methodeId } = req.query;
  const where = {};
  if (methodeId) where.methodeId = parseInt(methodeId);
  if (missionId) where.methode   = { localite: { missionId: parseInt(missionId) } };
  if (req.user && !canBypass(req.user.role)) {
    const ids = await getAccessibleProjetIds(req.user.id, req.user.role);
    where.AND = [...(where.AND || []), projetScopeWhere(['methode', 'localite', 'mission'], ids)];
  }

  // Même jointure que l'exploration des données (utils/specimenSearch), pour
  // que les deux fichiers disent la même chose d'une même tique.
  const tiques = await prisma.tique.findMany({
    where,
    include: includeWithHote,
    orderBy: [{ dateCollecte: 'desc' }, { id: 'desc' }],
  });

  const workbook  = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Tiques');
  worksheet.columns = [
    { header: 'ID',                key: 'id',              width: 8  },
    { header: 'ID terrain',        key: 'idTerrain',       width: 14 },
    // Genre et espèce séparés, comme l'export de l'exploration : la colonne
    // unique « Taxonomie » obligeait à redécouper la chaîne dans Excel.
    { header: 'Genre',             key: 'genre',           width: 20 },
    { header: 'Espèce',            key: 'espece',          width: 20 },
    { header: 'Nombre',            key: 'nombre',          width: 8  },
    { header: 'Sexe',              key: 'sexe',            width: 10 },
    { header: 'Stade',             key: 'stade',           width: 10 },
    // Codes NC / N / PG / G (cf. GORGEMENT_TIQUE).
    { header: 'Gorgement',         key: 'gorge',           width: 11 },
    { header: 'Hôte',              key: 'hote',            width: 20 },
    { header: 'ID hôte',           key: 'hoteId',          width: 14 },
    { header: 'Sexe hôte',         key: 'hoteSexe',        width: 10 },
    { header: 'Partie corps hôte', key: 'partieCorpsHote', width: 18 },
    { header: 'Date collecte',     key: 'dateCollecte',    width: 14 },
    { header: 'Projet',            key: 'projet',          width: 22 },
    { header: 'Mission',           key: 'mission',         width: 15 },
    { header: 'Localité',          key: 'localite',        width: 20 },
    { header: 'Région',            key: 'region',          width: 15 },
    { header: 'District',          key: 'district',        width: 14 },
    { header: 'Commune',           key: 'commune',         width: 14 },
    { header: 'Fokontany',         key: 'fokontany',       width: 18 },
    { header: 'Latitude',          key: 'latitude',        width: 12 },
    { header: 'Longitude',         key: 'longitude',       width: 12 },
    { header: 'Méthode',           key: 'methode',         width: 14 },
    { header: 'Type de méthode',   key: 'typeMethode',     width: 22 },
    { header: 'Solution',          key: 'solution',        width: 15 },
    { header: 'Boîte',             key: 'container',       width: 18 },
    { header: 'Position',          key: 'position',        width: 10 },
    { header: 'Notes',             key: 'notes',           width: 30 },
  ];
  worksheet.getRow(1).font      = { bold: true, color: { argb: 'FFFFFFFF' } };
  worksheet.getRow(1).fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF854F0B' } };
  worksheet.getRow(1).alignment = { horizontal: 'center' };

  tiques.forEach((t) => {
    const { genre, espece } = decomposeTaxon(t.taxonomie);
    const m   = t.methode;
    const loc = m.localite;
    worksheet.addRow({
      id:              t.id,
      idTerrain:       t.idTerrain,
      genre:           genre  ?? '',
      espece:          espece ?? '',
      nombre:          t.nombre,
      sexe:            t.sexe,
      stade:           t.stade,
      gorge:           t.gorge,
      hote:            t.hote?.taxonomieHote?.nom,
      hoteId:          t.hote?.idTerrain,
      hoteSexe:        t.hote?.sexe,
      partieCorpsHote: t.partieCorpsHote,
      dateCollecte:    t.dateCollecte ? t.dateCollecte.toISOString().split('T')[0] : null,
      projet:          loc.mission.projet?.nom ?? loc.mission.projet?.code,
      mission:         loc.mission.ordreMission,
      localite:        loc.nom,
      region:          loc.region,
      district:        loc.district,
      commune:         loc.commune,
      fokontany:       loc.fokontany,
      // Coordonnées du piège d'abord, de la localité en repli (cf. recherche).
      latitude:        m.latitude  ?? loc.latitude,
      longitude:       m.longitude ?? loc.longitude,
      methode:         m.typeMethode?.code && m.numero != null ? `${m.typeMethode.code}_${m.numero}` : m.typeMethode?.code,
      typeMethode:     m.typeMethode?.nom,
      solution:        t.solution?.nom,
      container:       t.container?.code,
      position:        t.position,
      notes:           t.notes,
    });
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=tiques.xlsx');
  await workbook.xlsx.write(res);
  res.end();
};

module.exports = { listTiques, getTique, mouvementsTique, determinationsTique, createTique, updateTique, deleteTique, bulkDeleteTiques, importExcel, exportExcel };
