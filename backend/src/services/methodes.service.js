const prisma   = require('../config/prisma');
const AppError = require('../utils/AppError');
const { generateIdTerrain, getLocaliteByMethode, generateHoteId } = require('../utils/idTerrain');
const { getAccessibleProjetIds, canBypass, projetScopeWhere, assertProjetAccessible } = require('../utils/access');
const { jourUTC, datePoseDe, datesMethode } = require('../utils/nuitPiege');

// Tables de spécimens dont la date de collecte suit celle de la méthode.
const TABLES_SPECIMENS = ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide', 'autreSpecimen'];

const INCLUDE_REFS = {
  localite: {
    select: {
      id: true, nom: true, region: true, latitude: true, longitude: true, altitudeM: true,
      mission: { select: { id: true, ordreMission: true } },
    },
  },
  typeMethode:       { select: { id: true, code: true, nom: true, requiresTrancheHoraire: true, nocturne: true } },
  typeHabitat:       { select: { id: true, nom: true } },
  typeEnvironnement: { select: { id: true, nom: true } },
};

const { filtrerMissions, filtrerLocalites, filtrerMethodes } = require('../utils/methodesParSpecimen');

const list = async ({ localiteId, typeMethodeId, search, pourSpecimen } = {}, user) => {
  const where = {};
  if (localiteId)    where.localiteId    = parseInt(localiteId);
  if (typeMethodeId) where.typeMethodeId = parseInt(typeMethodeId);
  if (search) {
    where.OR = [
      { typeMethode: { nom:  { contains: search, mode: 'insensitive' } } },
      { typeMethode: { code: { contains: search, mode: 'insensitive' } } },
      { notes:       { contains: search, mode: 'insensitive' } },
    ];
  }
  if (user && !canBypass(user.role)) {
    const ids = await getAccessibleProjetIds(user.id, user.role);
    Object.assign(where, projetScopeWhere(['localite', 'mission'], ids));
  }
  filtrerMethodes(where, pourSpecimen);
  return prisma.methodeCollecte.findMany({
    where,
    include: { ...INCLUDE_REFS, _count: { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true } } },
    orderBy: { createdAt: 'desc' },
  });
};

const getById = async (id, user) => {
  const methode = await prisma.methodeCollecte.findUnique({
    where: { id },
    include: {
      localite: {
        include: {
          mission: { select: { id: true, ordreMission: true, projet: { select: { code: true, nom: true } } } },
        },
      },
      typeMethode: true, typeHabitat: true, typeEnvironnement: true,
      moustiques: { select: { id: true, nombre: true, sexe: true, taxonomieId: true } },
      tiques:     { select: { id: true, nombre: true, sexe: true, taxonomieId: true } },
      puces:      { select: { id: true, nombre: true, sexe: true, taxonomieId: true } },
      phlebotomes: { select: { id: true, nombre: true, sexe: true, taxonomieId: true } },
      culicoides:  { select: { id: true, nombre: true, sexe: true, taxonomieId: true } },
      _count:     { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true } },
    },
  });
  if (!methode) throw AppError.notFound('Méthode introuvable');
  if (user && !canBypass(user.role)) {
    const ids = await getAccessibleProjetIds(user.id, user.role);
    assertProjetAccessible(methode.localite.mission.projetId, ids);
  }
  return methode;
};

const create = async (data) => {
  // datePose n'est plus saisie : elle découle de la date de collecte et du
  // type de méthode (cf. utils/nuitPiege.js).
  const { localiteId, typeMethodeId, numero, typeHabitatId, typeEnvironnementId, interieurExterieur, latitude, longitude, altitudeM, dateReleve, notes } = data;

  const [localite, typeMethode] = await Promise.all([
    prisma.localite.findUnique({ where: { id: parseInt(localiteId) } }),
    prisma.typeMethodeCollecte.findUnique({ where: { id: parseInt(typeMethodeId) } }),
  ]);
  if (!localite)    throw AppError.notFound('Localité introuvable');
  if (!typeMethode) throw AppError.notFound('Type de méthode introuvable');
  if (!typeMethode.actif) throw AppError.badRequest('Ce type de méthode est désactivé');

  return prisma.methodeCollecte.create({
    data: {
      localiteId:          parseInt(localiteId),
      typeMethodeId:       parseInt(typeMethodeId),
      numero:              numero ? parseInt(numero) : 1,
      typeHabitatId:       typeHabitatId       ? parseInt(typeHabitatId)       : null,
      typeEnvironnementId: typeEnvironnementId ? parseInt(typeEnvironnementId) : null,
      interieurExterieur:  interieurExterieur || null,
      latitude:            latitude   ? parseFloat(latitude)  : null,
      longitude:           longitude  ? parseFloat(longitude) : null,
      altitudeM:           altitudeM  ? parseFloat(altitudeM) : null,
      ...datesMethode(dateReleve, typeMethode.nocturne),
      notes:               notes      || null,
    },
    include: INCLUDE_REFS,
  });
};

const update = async (id, data, user) => {
  if (user && !canBypass(user.role)) {
    const current = await prisma.methodeCollecte.findUnique({ where: { id }, select: { localite: { select: { mission: { select: { projetId: true } } } } } });
    if (!current) throw AppError.notFound('Méthode introuvable');
    const ids = await getAccessibleProjetIds(user.id, user.role);
    assertProjetAccessible(current.localite.mission.projetId, ids);
  }
  const { typeMethodeId, numero, typeHabitatId, typeEnvironnementId, interieurExterieur, latitude, longitude, altitudeM, dateReleve, notes } = data;
  const patch = {};
  if (typeMethodeId       !== undefined) patch.typeMethodeId       = typeMethodeId       ? parseInt(typeMethodeId)       : null;
  if (numero              !== undefined) patch.numero              = numero ? parseInt(numero) : 1;
  if (typeHabitatId       !== undefined) patch.typeHabitatId       = typeHabitatId       ? parseInt(typeHabitatId)       : null;
  if (typeEnvironnementId !== undefined) patch.typeEnvironnementId = typeEnvironnementId ? parseInt(typeEnvironnementId) : null;
  if (interieurExterieur  !== undefined) patch.interieurExterieur  = interieurExterieur || null;
  if (latitude            !== undefined) patch.latitude            = latitude   ? parseFloat(latitude)  : null;
  if (longitude           !== undefined) patch.longitude           = longitude  ? parseFloat(longitude) : null;
  if (altitudeM           !== undefined) patch.altitudeM           = altitudeM  ? parseFloat(altitudeM) : null;
  if (notes               !== undefined) patch.notes               = notes;

  // Date de collecte ou type changés : la pose est recalculée, et la date des
  // spécimens déjà rattachés suit (elle découle de la méthode, cf.
  // specimenFactory). Avant le 2026-12-10, corriger la date d'une méthode
  // laissait ses spécimens à l'ancienne date.
  let nouvelleDate = null;
  if (dateReleve !== undefined || typeMethodeId !== undefined) {
    const actuelle = await prisma.methodeCollecte.findUnique({
      where: { id },
      select: {
        dateReleve: true, typeMethode: { select: { nocturne: true } },
        _count: { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true, autresSpecimens: true } },
      },
    });
    if (!actuelle) throw AppError.notFound('Méthode introuvable');

    let nocturne = actuelle.typeMethode.nocturne;
    if (patch.typeMethodeId) {
      const type = await prisma.typeMethodeCollecte.findUnique({ where: { id: patch.typeMethodeId }, select: { nocturne: true } });
      if (!type) throw AppError.notFound('Type de méthode introuvable');
      nocturne = type.nocturne;
    }

    const releve = dateReleve !== undefined ? jourUTC(dateReleve) : actuelle.dateReleve;
    const nbSpecimens = Object.values(actuelle._count).reduce((a, b) => a + b, 0);
    if (!releve && nbSpecimens > 0) {
      throw AppError.badRequest('La date de collecte ne peut pas être effacée : des spécimens sont rattachés à cette méthode.');
    }
    if (dateReleve !== undefined) patch.dateReleve = releve;
    patch.datePose = datePoseDe(releve, nocturne);

    const avant = actuelle.dateReleve ? actuelle.dateReleve.toISOString().slice(0, 10) : null;
    const apres = releve ? releve.toISOString().slice(0, 10) : null;
    if (nbSpecimens > 0 && avant !== apres) nouvelleDate = releve;
  }

  const ecriture = prisma.methodeCollecte.update({
    where: { id }, data: patch,
    include: { ...INCLUDE_REFS, _count: { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true } } },
  });
  if (!nouvelleDate) return ecriture;

  const resultats = await prisma.$transaction([
    ecriture,
    ...TABLES_SPECIMENS.map((t) => prisma[t].updateMany({ where: { methodeId: id }, data: { dateCollecte: nouvelleDate } })),
  ]);
  return resultats[0];
};

// Tout ce qui est rattaché à la méthode compte, hôtes et « autres spécimens »
// compris : jusqu'au 2026-12-10 ils n'étaient pas comptés, et la base les
// effaçait en cascade sans avertissement (hôtes avec biométrie et dissection).
const remove = async (id, user) => {
  const methode = await prisma.methodeCollecte.findUnique({
    where: { id },
    include: {
      _count: { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true, autresSpecimens: true, hotes: true } },
      localite: { select: { mission: { select: { projetId: true } } } },
    },
  });
  if (!methode) throw AppError.notFound('Méthode introuvable');
  if (user && !canBypass(user.role)) {
    const ids = await getAccessibleProjetIds(user.id, user.role);
    assertProjetAccessible(methode.localite.mission.projetId, ids);
  }
  const { hotes, ...specimens } = methode._count;
  const total = Object.values(specimens).reduce((a, b) => a + b, 0);
  if (total > 0) throw AppError.conflict(`Impossible — ${total} spécimen(s) liés à cette méthode.`);
  if (hotes > 0) throw AppError.conflict(`Impossible — ${hotes} hôte(s) liés à cette méthode. Supprimez-les d'abord.`);
  await prisma.methodeCollecte.delete({ where: { id } });
};

const previewId = async (methodeId) => {
  const localite = await getLocaliteByMethode(methodeId);
  if (!localite) throw AppError.notFound('Méthode introuvable');
  if (!localite.code) {
    return {
      idTerrain: null,
      warning:   "Cette localité n'a pas de code attribué — l'ID terrain ne pourra pas être généré.",
      localite:  { id: localite.id, nom: localite.nom },
    };
  }
  const idTerrain = await generateIdTerrain(methodeId);
  return { idTerrain, localite: { id: localite.id, code: localite.code, nom: localite.nom } };
};

// Aperçu de l'identifiant d'un hôte — format distinct des spécimens
// (HOTE_<AAAAMM>_<n>, pas besoin du code localité).
const previewHoteId = async (methodeId) => {
  const localite = await getLocaliteByMethode(methodeId);
  if (!localite) throw AppError.notFound('Méthode introuvable');
  const idTerrain = await generateHoteId(methodeId);
  return { idTerrain };
};

module.exports = { list, getById, create, update, remove, previewId, previewHoteId };
