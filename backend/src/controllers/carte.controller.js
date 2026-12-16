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

  const [rawMoustiques, rawTiques, rawPuces, rawPhlebotomes, rawCulicoides] = await Promise.all([
    autorises.includes('moustique')
      ? prisma.moustique.findMany({ where: { methodeId: { in: methodeIds } }, include, orderBy: { createdAt: 'desc' } })
      : [],
    autorises.includes('tique')
      ? prisma.tique.findMany({ where: { methodeId: { in: methodeIds } }, include, orderBy: { createdAt: 'desc' } })
      : [],
    autorises.includes('puce')
      ? prisma.puce.findMany({ where: { methodeId: { in: methodeIds } }, include, orderBy: { createdAt: 'desc' } })
      : [],
    autorises.includes('phlebotome')
      ? prisma.phlebotome.findMany({ where: { methodeId: { in: methodeIds } }, include, orderBy: { createdAt: 'desc' } })
      : [],
    autorises.includes('culicoide')
      ? prisma.culicoide.findMany({ where: { methodeId: { in: methodeIds } }, include, orderBy: { createdAt: 'desc' } })
      : [],
  ]);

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
      specimens.moustique = { total: m._count.moustiques, items: (moustiquesMap[m.id] || []).slice(0, 3) };
    }
    if (autorises.includes('tique') && m._count.tiques > 0) {
      specimens.tique = { total: m._count.tiques, items: (tiquesMap[m.id] || []).slice(0, 3) };
    }
    if (autorises.includes('puce') && m._count.puces > 0) {
      specimens.puce = { total: m._count.puces, items: (pucesMap[m.id] || []).slice(0, 3) };
    }
    if (autorises.includes('phlebotome') && m._count.phlebotomes > 0) {
      specimens.phlebotome = { total: m._count.phlebotomes, items: (phlebotomesMap[m.id] || []).slice(0, 3) };
    }
    if (autorises.includes('culicoide') && m._count.culicoides > 0) {
      specimens.culicoide = { total: m._count.culicoides, items: (culicoidesMap[m.id] || []).slice(0, 3) };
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
