// backend/src/controllers/puces.controller.js
// CRUD factorisé via specimenFactory/specimenControllerFactory (voir ces
// fichiers pour le socle partagé avec moustiques/tiques/autres-spécimens) +
// Import/Export Excel, propres à ce type (avec hôte associé).
// Conforme CDC : taxonomie obligatoire (FK).

const prisma  = require('../config/prisma');
const ExcelJS = require('exceljs');
const { libelleTaxonomie } = require('../utils/taxonomyResolve');
const { refsReason } = require('../utils/specimenRefs');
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
  model: 'puce',
  entityLabel: 'Puce',
  labelLower: 'puce',
  refsKey: 'puce',
  includeBase,
  searchClauses: (search) => [
    { taxonomie: { nom: { contains: search, mode: 'insensitive' } } },
    { taxonomie: { parent: { nom: { contains: search, mode: 'insensitive' } } } },
    { idTerrain: { contains: search, mode: 'insensitive' } },
    { notes:     { contains: search, mode: 'insensitive' } },
  ],
  taxonomieRequired: true,
  taxoType: 'puce',
  hasHoteId: true,
  hasTypeSpecimen: false,
  splitContainerTypes: ['BOITE'],
  containerTypes: ['BOITE'],
  extraFields: [],
  deleteBlockedMessage: (refs) =>
    `Suppression impossible : cette puce est référencée par ${refsReason(refs)}. Détachez-la du laboratoire / du pool avant de la supprimer.`,
});

const {
  list: listPuces, getOne: getPuce, mouvements: mouvementsPuce, determinations: determinationsPuce, create: createPuce,
  update: updatePuce, remove: deletePuce, removeMany: bulkDeletePuces,
} = createSpecimenController(service, {
  entityLabel: 'Puce',
  itemsKey: 'puces',
  itemKey: 'puce',
  messages: {
    created: 'Puce enregistrée', updated: 'Puce mise à jour', deleted: 'Puce supprimée',
    bulkDeleted: (n, skipped) => `${n} puce(s) supprimée(s)${skipped ? ` — ${skipped} conservée(s) car référencée(s) par le laboratoire` : ''}`,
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

  const puces = await prisma.puce.findMany({
    where,
    include: {
      methode:   { select: { typeMethode: { select: { nom: true } }, localite: { select: { nom: true, region: true, latitude: true, longitude: true, mission: { select: { ordreMission: true } } } } } },
      hote:      { include: { taxonomieHote: { select: { nom: true } } } },
      taxonomie:    { include: { parent: { include: { parent: { include: { parent: { include: { parent: true } } } } } } } },
      solution:  { select: { nom: true } },
      container: { select: { code: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  const workbook  = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Puces');
  worksheet.columns = [
    { header: 'ID',             key: 'id',             width: 8  },
    { header: 'ID terrain',     key: 'idTerrain',      width: 14 },
    { header: 'Mission',        key: 'mission',        width: 15 },
    { header: 'Localité',       key: 'localite',       width: 20 },
    { header: 'Région',         key: 'region',         width: 15 },
    { header: 'Latitude',       key: 'latitude',       width: 12 },
    { header: 'Longitude',      key: 'longitude',      width: 12 },
    { header: 'Méthode',        key: 'methode',        width: 20 },
    { header: 'Taxonomie',      key: 'taxonomie',      width: 25 },
    { header: 'Nombre',         key: 'nombre',         width: 8  },
    { header: 'Sexe',           key: 'sexe',           width: 10 },
    { header: 'Stade',          key: 'stade',          width: 10 },
    { header: 'Hôte',           key: 'hote',           width: 20 },
    { header: 'Solution',       key: 'solution',       width: 15 },
    { header: 'Container',      key: 'container',      width: 18 },
    { header: 'Position',       key: 'position',       width: 12 },
    { header: 'Date collecte',  key: 'dateCollecte',   width: 15 },
    { header: 'Notes',          key: 'notes',          width: 30 },
  ];
  worksheet.getRow(1).font      = { bold: true, color: { argb: 'FFFFFFFF' } };
  worksheet.getRow(1).fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF185FA5' } };
  worksheet.getRow(1).alignment = { horizontal: 'center' };

  puces.forEach((p) => {
    worksheet.addRow({
      id:             p.id,
      idTerrain:      p.idTerrain,
      mission:        p.methode.localite.mission.ordreMission,
      localite:       p.methode.localite.nom,
      region:         p.methode.localite.region,
      latitude:       p.methode.localite.latitude,
      longitude:      p.methode.localite.longitude,
      methode:        p.methode.typeMethode?.nom,
      taxonomie:      libelleTaxonomie(p.taxonomie),
      nombre:         p.nombre,
      sexe:           p.sexe,
      stade:          p.stade,
      hote:           p.hote?.taxonomieHote?.nom,
      solution:       p.solution?.nom,
      container:      p.container?.code,
      position:       p.position,
      dateCollecte:   p.dateCollecte ? p.dateCollecte.toISOString().split('T')[0] : null,
      notes:          p.notes,
    });
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=puces.xlsx');
  await workbook.xlsx.write(res);
  res.end();
};

module.exports = { listPuces, getPuce, mouvementsPuce, determinationsPuce, createPuce, updatePuce, deletePuce, bulkDeletePuces, exportExcel };
