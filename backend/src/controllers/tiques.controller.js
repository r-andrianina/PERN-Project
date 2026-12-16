// backend/src/controllers/tiques.controller.js
// CRUD factorisé via specimenFactory/specimenControllerFactory (voir ces
// fichiers pour le socle partagé avec moustiques/puces/autres-spécimens) +
// Import/Export Excel, propres à ce type (avec hôte associé).
// Conforme CDC : taxonomie obligatoire (FK).

const prisma  = require('../config/prisma');
const ExcelJS = require('exceljs');
const { decomposeTaxon } = require('../utils/taxonomyResolve');
const { includeWithHote } = require('../utils/specimenSearch');
const { refsReason } = require('../utils/specimenRefs');
const { GORGEMENT_TIQUE } = require('../schemas/specimens.schema');

// Gorgement d'une tique : la table commune aux moustiques, plus « partiellement
// gorgée ». Gravide / semi-gravide, sans objet ici, retombent sur « non renseigné ».
const GORGE_PARTIEL = { PG: 'PG', PARTIEL: 'PG', PARTIELLEMENT_GORGE: 'PG', PARTIELLEMENT_GORGEE: 'PG', 'PARTIELLEMENT_GORGÉ': 'PG', 'PARTIELLEMENT_GORGÉE': 'PG', PARTIALLY_ENGORGED: 'PG' };
const gorgeTique = (brut) => {
  const k = normalizeKey(brut);
  const v = GORGE_PARTIEL[k] ?? BLOOD_MEAL[k];
  return GORGEMENT_TIQUE.includes(v) ? v : 'NC';
};
const { getAccessibleProjetIds, canBypass, projetScopeWhere } = require('../utils/access');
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

module.exports = { listTiques, getTique, mouvementsTique, determinationsTique, createTique, updateTique, deleteTique, bulkDeleteTiques, exportExcel };
