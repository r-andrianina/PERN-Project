// backend/src/controllers/phlebotomes.controller.js
// Phlébotomes — table propre depuis le 2026-12-04 (auparavant : écran
// générique des « autres spécimens »). CRUD par specimenFactory /
// specimenControllerFactory, comme moustiques, tiques et puces ; pas d'hôte.
// Deux caractères propres : état abdominal (femelles) et montage sur lame.

const prisma  = require('../config/prisma');
const ExcelJS = require('exceljs');
const { decomposeTaxon } = require('../utils/taxonomyResolve');
const { refsReason } = require('../utils/specimenRefs');
const { getAccessibleProjetIds, canBypass, projetScopeWhere } = require('../utils/access');
const { includeBase: includeExport } = require('../utils/specimenSearch');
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
  taxonomie: { include: { parent: { include: { parent: { include: { parent: { include: { parent: true } } } } } } } },
  solution:  { select: { id: true, nom: true } },
  container: { select: { id: true, code: true, type: true } },
};

const service = createSpecimenService({
  model: 'phlebotome',
  entityLabel: 'Phlebotome',
  labelLower: 'phlébotome',
  refsKey: 'phlebotome',
  includeBase,
  searchClauses: (search) => [
    { taxonomie: { nom: { contains: search, mode: 'insensitive' } } },
    { taxonomie: { parent: { nom: { contains: search, mode: 'insensitive' } } } },
    { idTerrain: { contains: search, mode: 'insensitive' } },
    { notes:     { contains: search, mode: 'insensitive' } },
  ],
  taxonomieRequired: true,
  taxoType: 'phlebotome',
  hasHoteId: false,
  hasTypeSpecimen: false,
  splitContainerTypes: ['BOITE'],
  containerTypes: ['BOITE'],
  extraFields: ['etatAbdominal', 'montage'],
  deleteBlockedMessage: (refs) =>
    `Suppression impossible : ce phlébotome est référencé par ${refsReason(refs)}. Détachez-le du laboratoire / du pool avant de le supprimer.`,
});

const {
  list: listPhlebotomes, getOne: getPhlebotome, mouvements: mouvementsPhlebotome, determinations: determinationsPhlebotome, create: createPhlebotome,
  update: updatePhlebotome, remove: deletePhlebotome, removeMany: bulkDeletePhlebotomes,
} = createSpecimenController(service, {
  entityLabel: 'Phlebotome',
  itemsKey: 'phlebotomes',
  itemKey: 'phlebotome',
  messages: {
    created: 'Phlébotome enregistré', updated: 'Phlébotome mis à jour', deleted: 'Phlébotome supprimé',
    bulkDeleted: (n, skipped) => `${n} phlébotome(s) supprimé(s)${skipped ? ` — ${skipped} conservé(s) car référencé(s) par le laboratoire` : ''}`,
  },
});

/** Libellés d'export (les codes restent en base). */
const ETAT_LIBELLE = { a_jeun: 'À jeun', gorge: 'Gorgée', semi_gravide: 'Semi-gravide', gravide: 'Gravide' };

// GET /phlebotomes/export?missionId=&methodeId=
const exportExcel = async (req, res) => {
  const { missionId, methodeId } = req.query;
  const where = {};
  if (methodeId) where.methodeId = parseInt(methodeId);
  if (missionId) where.methode   = { localite: { missionId: parseInt(missionId) } };
  if (req.user && !canBypass(req.user.role)) {
    const ids = await getAccessibleProjetIds(req.user.id, req.user.role);
    where.AND = [projetScopeWhere(['methode', 'localite', 'mission'], ids)];
  }

  // Même jointure que l'exploration (utils/specimenSearch) : les deux fichiers
  // disent la même chose d'une même fiche.
  const fiches = await prisma.phlebotome.findMany({
    where, include: includeExport, orderBy: [{ dateCollecte: 'desc' }, { id: 'desc' }],
  });

  const workbook  = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Phlébotomes');
  worksheet.columns = [
    { header: 'ID',              key: 'id',            width: 8  },
    { header: 'ID terrain',      key: 'idTerrain',     width: 14 },
    { header: 'Genre',           key: 'genre',         width: 20 },
    { header: 'Espèce',          key: 'espece',        width: 20 },
    { header: 'Nombre',          key: 'nombre',        width: 8  },
    { header: 'Sexe',            key: 'sexe',          width: 10 },
    { header: 'Stade',           key: 'stade',         width: 10 },
    { header: 'État abdominal',  key: 'etatAbdominal', width: 15 },
    { header: 'Monté sur lame',  key: 'montage',       width: 14 },
    { header: 'Date collecte',   key: 'dateCollecte',  width: 14 },
    { header: 'Projet',          key: 'projet',        width: 22 },
    { header: 'Mission',         key: 'mission',       width: 15 },
    { header: 'Localité',        key: 'localite',      width: 20 },
    { header: 'Région',          key: 'region',        width: 15 },
    { header: 'District',        key: 'district',      width: 14 },
    { header: 'Commune',         key: 'commune',       width: 14 },
    { header: 'Fokontany',       key: 'fokontany',     width: 18 },
    { header: 'Latitude',        key: 'latitude',      width: 12 },
    { header: 'Longitude',       key: 'longitude',     width: 12 },
    { header: 'Méthode',         key: 'methode',       width: 14 },
    { header: 'Type de méthode', key: 'typeMethode',   width: 22 },
    { header: 'Solution',        key: 'solution',      width: 15 },
    { header: 'Boîte',           key: 'container',     width: 18 },
    { header: 'Position',        key: 'position',      width: 10 },
    { header: 'Notes',           key: 'notes',         width: 30 },
  ];
  worksheet.getRow(1).font      = { bold: true, color: { argb: 'FFFFFFFF' } };
  worksheet.getRow(1).fill      = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF7C3AED' } };
  worksheet.getRow(1).alignment = { horizontal: 'center' };

  for (const p of fiches) {
    const { genre, espece } = decomposeTaxon(p.taxonomie);
    const m = p.methode;
    const loc = m.localite;
    worksheet.addRow({
      id: p.id, idTerrain: p.idTerrain, genre: genre ?? '', espece: espece ?? '',
      nombre: p.nombre, sexe: p.sexe, stade: p.stade,
      etatAbdominal: ETAT_LIBELLE[p.etatAbdominal] ?? '',
      montage:       p.montage == null ? '' : (p.montage ? 'Oui' : 'Non'),
      dateCollecte:  p.dateCollecte ? p.dateCollecte.toISOString().split('T')[0] : null,
      projet:   loc.mission.projet?.nom ?? loc.mission.projet?.code,
      mission:  loc.mission.ordreMission,
      localite: loc.nom, region: loc.region, district: loc.district, commune: loc.commune, fokontany: loc.fokontany,
      // Coordonnées du piège d'abord, de la localité en repli (cf. recherche).
      latitude:  m.latitude  ?? loc.latitude,
      longitude: m.longitude ?? loc.longitude,
      methode:     m.typeMethode?.code && m.numero != null ? `${m.typeMethode.code}_${m.numero}` : m.typeMethode?.code,
      typeMethode: m.typeMethode?.nom,
      solution: p.solution?.nom, container: p.container?.code, position: p.position, notes: p.notes,
    });
  }

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename=phlebotomes.xlsx');
  await workbook.xlsx.write(res);
  res.end();
};

module.exports = {
  listPhlebotomes, getPhlebotome, mouvementsPhlebotome, determinationsPhlebotome, createPhlebotome, updatePhlebotome,
  deletePhlebotome, bulkDeletePhlebotomes, exportExcel,
};
