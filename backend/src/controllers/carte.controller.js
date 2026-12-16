// backend/src/controllers/carte.controller.js
// Agrège les spécimens par méthode de collecte géolocalisée.
// Respecte le RBAC : seuls les types autorisés dans specimensAutorises sont renvoyés.

const prisma = require('../config/prisma');
const { BYPASS_ROLES } = require('../config/rbac');
const { libelleTaxonomie, TAXONOMIE_INCLUDE } = require('../utils/taxonomyResolve');
const { getAccessibleProjetIds, projetScopeWhere } = require('../utils/access');

// Utilise l'implémentation partagée : cette copie locale prenait le parent
// direct pour le genre et affichait donc le SOUS-GENRE sur les points de carte
// ("Stegomyia aegypti" au lieu de "Aedes aegypti").
const taxoLabel = libelleTaxonomie;

// Exemples renvoyés par point (la bulle en montre 2) et tables SQL par type.
const EXEMPLES_PAR_POINT = 3;
const TABLES = {
  moustique:  { table: 'moustiques',  model: 'moustique' },
  tique:      { table: 'tiques',      model: 'tique' },
  puce:       { table: 'puces',       model: 'puce' },
  phlebotome: { table: 'phlebotomes', model: 'phlebotome' },
  culicoide:  { table: 'culicoides',  model: 'culicoide' },
};

// GET /api/v1/carte/specimens
const getSpecimens = async (req, res) => {
  const autorises = BYPASS_ROLES.includes(req.user.role)
    ? ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide']
    : (req.user.specimensAutorises || []);

  if (autorises.length === 0) return res.json({ points: [] });

  // Cloisonnement par projet (2026-09-16).
  //
  // La carte ne filtrait que par TYPE de spécimen : un chercheur affecté à un
  // seul projet voyait les coordonnées GPS de tous les pièges de l'institut.
  // Pour des sites de terrain, une position de piège n'est pas une donnée
  // anodine — elle désigne un lieu physique qu'on peut aller visiter.
  //
  // Le filtre porte sur les MÉTHODES seules : les spécimens sont ensuite
  // cherchés par `methodeId in methodeIds`, donc ils héritent du périmètre
  // sans qu'il faille répéter la clause sur les trois requêtes qui suivent.
  const projetIds = await getAccessibleProjetIds(req.user.id, req.user.role);

  // Récupérer toutes les méthodes géolocalisées
  const methodes = await prisma.methodeCollecte.findMany({
    where: {
      latitude:  { not: null },
      longitude: { not: null },
      ...projetScopeWhere(['localite', 'mission'], projetIds),
    },
    include: {
      localite: {
        select: {
          id: true, nom: true, region: true, district: true,
          mission: {
            select: {
              ordreMission: true,
              projet: { select: { code: true, nom: true } },
            },
          },
        },
      },
      typeMethode: { select: { nom: true, code: true } },
      _count:      { select: { moustiques: true, tiques: true, puces: true, phlebotomes: true, culicoides: true } },
    },
  });

  const methodeIds = methodes.map(m => m.id);

  // Une requête par type autorisé (batch) — évite le N+1
  // Profondeur 3 : le genre peut se trouver derrière un sous-genre.
  const include = { taxonomie: TAXONOMIE_INCLUDE };
  const mapItem = x => ({
    id:        x.id,
    idTerrain: x.idTerrain,
    taxonomie: taxoLabel(x.taxonomie),
    sexe:      x.sexe,
    stade:     x.stade,
    methodeId: x.methodeId,
  });

  // Seuls les EXEMPLES_PAR_POINT derniers spécimens de chaque méthode
  // s'affichent dans la bulle ; les totaux viennent de _count. Avant le
  // 2026-12-09, TOUS les spécimens étaient lus avec leur taxonomie sur 4
  // niveaux puis jetés après les 3 premiers — la requête grossissait avec la
  // base entière. On choisit les ids en SQL (rang par méthode), puis on ne
  // charge que ceux-là. À date de création égale (un import crée tout son
  // fichier dans la même transaction), l'ordre d'insertion départage : avant,
  // l'ordre de ces ex aequo était laissé au hasard de PostgreSQL.
  const derniers = async (type) => {
    if (!autorises.includes(type) || methodeIds.length === 0) return [];
    const { table, model } = TABLES[type];
    const rangs = await prisma.$queryRawUnsafe(
      `SELECT id FROM (
         SELECT id, ROW_NUMBER() OVER (PARTITION BY methode_id ORDER BY created_at DESC, id ASC) AS rang
         FROM "${table}" WHERE methode_id = ANY($1::int[])
       ) s WHERE rang <= $2`,
      methodeIds, EXEMPLES_PAR_POINT,
    );
    if (rangs.length === 0) return [];
    return prisma[model].findMany({
      where: { id: { in: rangs.map((r) => r.id) } }, include, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  };

  const [rawMoustiques, rawTiques, rawPuces, rawPhlebotomes, rawCulicoides] = await Promise.all(
    ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide'].map(derniers),
  );

  // Grouper par methodeId (Map pour O(1))
  const byMethode = (rows) => rows.reduce((acc, x) => {
    (acc[x.methodeId] = acc[x.methodeId] || []).push(mapItem(x));
    return acc;
  }, {});

  const moustiquesMap = byMethode(rawMoustiques);
  const tiquesMap     = byMethode(rawTiques);
  const pucesMap      = byMethode(rawPuces);
  const phlebotomesMap = byMethode(rawPhlebotomes);
  const culicoidesMap  = byMethode(rawCulicoides);

  const points = methodes.map(m => {
    const specimens = {};

    if (autorises.includes('moustique') && m._count.moustiques > 0) {
      specimens.moustique = { total: m._count.moustiques, items: (moustiquesMap[m.id] || []).slice(0, EXEMPLES_PAR_POINT) };
    }
    if (autorises.includes('tique') && m._count.tiques > 0) {
      specimens.tique = { total: m._count.tiques, items: (tiquesMap[m.id] || []).slice(0, EXEMPLES_PAR_POINT) };
    }
    if (autorises.includes('puce') && m._count.puces > 0) {
      specimens.puce = { total: m._count.puces, items: (pucesMap[m.id] || []).slice(0, EXEMPLES_PAR_POINT) };
    }
    if (autorises.includes('phlebotome') && m._count.phlebotomes > 0) {
      specimens.phlebotome = { total: m._count.phlebotomes, items: (phlebotomesMap[m.id] || []).slice(0, EXEMPLES_PAR_POINT) };
    }
    if (autorises.includes('culicoide') && m._count.culicoides > 0) {
      specimens.culicoide = { total: m._count.culicoides, items: (culicoidesMap[m.id] || []).slice(0, EXEMPLES_PAR_POINT) };
    }

    const totalVisible = Object.values(specimens).reduce((s, v) => s + (v?.total || 0), 0);
    if (totalVisible === 0) return null;

    return {
      methodeId:      m.id,
      latitude:       m.latitude,
      longitude:      m.longitude,
      // Depuis « 1 methode = 1 nuit-piege » (2026-09-16), dateReleve EST le
      // matin de collecte, commun a tous les specimens du point. Auparavant on
      // exposait datePose sous ce nom : la carte affichait alors une date
      // differente de la fiche du specimen pour 313 moustiques sur 756.
      dateCollecte:   m.dateReleve ? m.dateReleve.toISOString().split('T')[0] : null,
      typeMethode:    m.typeMethode,
      localite:       m.localite,
      specimens,
      totalSpecimens: totalVisible,
    };
  });

  return res.json({ points: points.filter(Boolean) });
};

module.exports = { getSpecimens };
