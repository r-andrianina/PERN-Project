// backend/src/controllers/dashboard.controller.js
// Statistiques agrégées pour les graphiques du dashboard.
// Filtre par specimensAutorises (RBAC).

const prisma = require('../config/prisma');
const { BYPASS_ROLES } = require('../config/rbac');
const { Prisma } = require('@prisma/client');
const { getAccessibleProjetIds, projetScopeWhere } = require('../utils/access');
const { libelleTaxonomie, TAXONOMIE_INCLUDE } = require('../utils/taxonomyResolve');

// Génère les 6 derniers mois (du plus ancien au plus récent)
function derniersMois(n = 6) {
  const mois = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    d.setHours(0, 0, 0, 0);
    mois.push({
      // Clé construite sur les composantes LOCALES, jamais via toISOString()
      // (corrigé le 2026-09-16). La date est minuit LOCAL du 1er du mois ; en
      // UTC+3 — le fuseau de Madagascar — toISOString() le ramène au 31 du
      // mois précédent à 21 h, et la clé désignait donc le MOIS D'AVANT.
      // Conséquence : chaque barre du graphique portait l'étiquette du mois
      // suivant ses données, et le mois courant n'apparaissait jamais.
      key:   `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, // "2025-11"
      label: d.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }), // "nov. 25"
      date:  d,
    });
  }
  return mois;
}

// GET /api/v1/dashboard/stats
const getStats = async (req, res) => {
  const autorises = BYPASS_ROLES.includes(req.user.role)
    ? ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide']
    : (req.user.specimensAutorises || []);

  // Cloisonnement par projet (2026-09-16).
  //
  // Le tableau de bord ne filtrait que par TYPE de spécimen : un chercheur
  // affecté à un seul projet lisait les totaux, les courbes mensuelles et le
  // top des espèces de TOUT l'institut. Des effectifs agrégés restent une
  // donnée de recherche — ils disent ce qui a été collecté, où, et en quelle
  // quantité, avant publication.
  //
  // getAdminStats n'est pas concerné : sa route est réservée aux admins, qui
  // bypassent le cloisonnement de toute façon.
  const projetIds   = await getAccessibleProjetIds(req.user.id, req.user.role);
  const scopeSpec   = projetScopeWhere(['localite', 'mission'], projetIds);
  const scopeMission = projetIds === null ? {} : { projetId: { in: projetIds } };
  const scopeProjet  = projetIds === null ? {} : { id:        { in: projetIds } };

  // Même filtre pour le SQL brut des courbes mensuelles. Un tableau VIDE doit
  // donner « aucune donnée » et non « aucun filtre » : sans le cas explicite,
  // Prisma.join([]) lève, et un IN () vide serait une erreur SQL.
  const filtreProjetSql = projetIds === null
    ? Prisma.empty
    : projetIds.length === 0
      ? Prisma.sql`AND FALSE`
      : Prisma.sql`AND localite_id IN (
          SELECT l.id FROM localites l
          JOIN missions m ON m.id = l.mission_id
          WHERE m.projet_id IN (${Prisma.join(projetIds)})
        )`;

  // ── Totaux scalaires + missions récentes (toujours fetchés) ──
  const [
    totalProjets,
    totalMissions,
    aggMoustiques,
    aggTiques,
    aggPuces,
    aggPhlebotomes,
    aggCulicoides,
    missionsRecentes,
  ] = await Promise.all([
    prisma.projet.count({ where: scopeProjet }),
    prisma.mission.count({ where: scopeMission }),
    autorises.includes('moustique')
      ? prisma.moustique.aggregate({ _sum: { nombre: true }, where: scopeSpec })
      : null,
    autorises.includes('tique')
      ? prisma.tique.aggregate({ _sum: { nombre: true }, where: scopeSpec })
      : null,
    autorises.includes('puce')
      ? prisma.puce.aggregate({ _sum: { nombre: true }, where: scopeSpec })
      : null,
    autorises.includes('phlebotome')
      ? prisma.phlebotome.aggregate({ _sum: { nombre: true }, where: scopeSpec })
      : null,
    autorises.includes('culicoide')
      ? prisma.culicoide.aggregate({ _sum: { nombre: true }, where: scopeSpec })
      : null,
    prisma.mission.findMany({
      where:   scopeMission,
      take:    6,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, ordreMission: true,
        projet: { select: { nom: true } },
        _count: { select: { localites: true } },
      },
    }),
  ]);

  const totaux = {
    projets:    totalProjets,
    missions:   totalMissions,
    moustiques: autorises.includes('moustique') ? Number(aggMoustiques._sum.nombre ?? 0) : null,
    tiques:     autorises.includes('tique')     ? Number(aggTiques._sum.nombre     ?? 0) : null,
    puces:      autorises.includes('puce')      ? Number(aggPuces._sum.nombre      ?? 0) : null,
    phlebotomes: autorises.includes('phlebotome') ? Number(aggPhlebotomes._sum.nombre ?? 0) : null,
    culicoides:  autorises.includes('culicoide')  ? Number(aggCulicoides._sum.nombre  ?? 0) : null,
  };

  if (autorises.length === 0) {
    return res.json({ parMois: [], topEspeces: [], autorises: [], totaux, missionsRecentes });
  }

  const mois    = derniersMois(6);
  const dateMin = mois[0].date;

  // ── Collectes par mois pour chaque type autorisé ─────────────
  const rawQueries = [];

  if (autorises.includes('moustique')) {
    rawQueries.push(
      prisma.$queryRaw`
        SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(date_collecte, created_at)), 'YYYY-MM') AS mois,
               COALESCE(SUM(nombre), 0)::int AS total
        FROM moustiques
        WHERE COALESCE(date_collecte, created_at) >= ${dateMin}
        ${filtreProjetSql}
        GROUP BY 1
      `.then(rows => ({ type: 'moustique', rows }))
    );
  }
  if (autorises.includes('tique')) {
    rawQueries.push(
      prisma.$queryRaw`
        SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(date_collecte, created_at)), 'YYYY-MM') AS mois,
               COALESCE(SUM(nombre), 0)::int AS total
        FROM tiques
        WHERE COALESCE(date_collecte, created_at) >= ${dateMin}
        ${filtreProjetSql}
        GROUP BY 1
      `.then(rows => ({ type: 'tique', rows }))
    );
  }
  if (autorises.includes('puce')) {
    rawQueries.push(
      prisma.$queryRaw`
        SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(date_collecte, created_at)), 'YYYY-MM') AS mois,
               COALESCE(SUM(nombre), 0)::int AS total
        FROM puces
        WHERE COALESCE(date_collecte, created_at) >= ${dateMin}
        ${filtreProjetSql}
        GROUP BY 1
      `.then(rows => ({ type: 'puce', rows }))
    );
  }
  if (autorises.includes('phlebotome')) {
    rawQueries.push(
      prisma.$queryRaw`
        SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(date_collecte, created_at)), 'YYYY-MM') AS mois,
               COALESCE(SUM(nombre), 0)::int AS total
        FROM phlebotomes
        WHERE COALESCE(date_collecte, created_at) >= ${dateMin}
        ${filtreProjetSql}
        GROUP BY 1
      `.then(rows => ({ type: 'phlebotome', rows }))
    );
  }
  if (autorises.includes('culicoide')) {
    rawQueries.push(
      prisma.$queryRaw`
        SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(date_collecte, created_at)), 'YYYY-MM') AS mois,
               COALESCE(SUM(nombre), 0)::int AS total
        FROM culicoides
        WHERE COALESCE(date_collecte, created_at) >= ${dateMin}
        ${filtreProjetSql}
        GROUP BY 1
      `.then(rows => ({ type: 'culicoide', rows }))
    );
  }

  const rawResults = await Promise.all(rawQueries);

  // Construire le tableau parMois en remplissant les mois sans données
  const parMois = mois.map(m => {
    const entry = { mois: m.label };
    autorises.forEach(t => { entry[t] = 0; });
    return entry;
  });

  rawResults.forEach(({ type, rows }) => {
    rows.forEach(row => {
      const idx = mois.findIndex(m => m.key === row.mois);
      if (idx !== -1) parMois[idx][type] = Number(row.total);
    });
  });

  // ── Top 5 espèces toutes collections confondues ──────────────
  const topQueries = [];

  if (autorises.includes('moustique')) {
    topQueries.push(
      prisma.moustique.groupBy({
        by: ['taxonomieId'],
        where: scopeSpec,
        _sum: { nombre: true },
        orderBy: { _sum: { nombre: 'desc' } },
        take: 5,
      }).then(rows => rows.map(r => ({ taxonomieId: r.taxonomieId, total: r._sum.nombre || 0, type: 'moustique' })))
    );
  }
  if (autorises.includes('tique')) {
    topQueries.push(
      prisma.tique.groupBy({
        by: ['taxonomieId'],
        where: scopeSpec,
        _sum: { nombre: true },
        orderBy: { _sum: { nombre: 'desc' } },
        take: 5,
      }).then(rows => rows.map(r => ({ taxonomieId: r.taxonomieId, total: r._sum.nombre || 0, type: 'tique' })))
    );
  }
  if (autorises.includes('puce')) {
    topQueries.push(
      prisma.puce.groupBy({
        by: ['taxonomieId'],
        where: scopeSpec,
        _sum: { nombre: true },
        orderBy: { _sum: { nombre: 'desc' } },
        take: 5,
      }).then(rows => rows.map(r => ({ taxonomieId: r.taxonomieId, total: r._sum.nombre || 0, type: 'puce' })))
    );
  }
  if (autorises.includes('phlebotome')) {
    topQueries.push(
      prisma.phlebotome.groupBy({
        by: ['taxonomieId'],
        where: scopeSpec,
        _sum: { nombre: true },
        orderBy: { _sum: { nombre: 'desc' } },
        take: 5,
      }).then(rows => rows.map(r => ({ taxonomieId: r.taxonomieId, total: r._sum.nombre || 0, type: 'phlebotome' })))
    );
  }
  if (autorises.includes('culicoide')) {
    topQueries.push(
      prisma.culicoide.groupBy({
        by: ['taxonomieId'],
        where: scopeSpec,
        _sum: { nombre: true },
        orderBy: { _sum: { nombre: 'desc' } },
        take: 5,
      }).then(rows => rows.map(r => ({ taxonomieId: r.taxonomieId, total: r._sum.nombre || 0, type: 'culicoide' })))
    );
  }

  const topRaw = (await Promise.all(topQueries)).flat();

  // Enrichir avec les noms de taxonomie.
  //
  // Via l'implémentation partagée (corrigé le 2026-09-18). Cette copie locale
  // prenait le PARENT DIRECT pour le genre :
  //
  //     t.parent?.nom ? `${t.parent.nom} ${t.nom}` : t.nom
  //
  // Or le parent direct d'une espèce est souvent un SOUS-GENRE. Le top des
  // espèces affichait donc « Stegomyia aegypti » au lieu d'Aedes aegypti, et
  // « Cellia gambiae » au lieu d'Anopheles gambiae — vu à l'écran sur les
  // données de dev. `libelleTaxonomie` remonte l'arbre jusqu'au genre, ce qui
  // exige l'include profond de TAXONOMIE_INCLUDE.
  //
  // Exactement le défaut que carte.controller.js avait déjà corrigé de son
  // côté ; c'était la dernière copie locale de cette règle.
  const taxoIds = [...new Set(topRaw.map(r => r.taxonomieId))];
  const taxos   = await prisma.taxonomieSpecimen.findMany({
    where: { id: { in: taxoIds } },
    ...TAXONOMIE_INCLUDE,
  });
  const taxoMap = Object.fromEntries(taxos.map(t => [t.id, libelleTaxonomie(t)]));

  const topEspeces = topRaw
    .map(r => ({ nom: taxoMap[r.taxonomieId] || `#${r.taxonomieId}`, total: r.total, type: r.type }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 8);

  return res.json({ parMois, topEspeces, autorises, totaux, missionsRecentes });
};

// GET /api/v1/dashboard/admin-stats  (admin uniquement)
// Métriques d'usage par utilisateur + totaux globaux.
const getAdminStats = async (req, res) => {
  const SPECIMEN_ENTITIES = ['Moustique', 'Tique', 'Puce', 'Phlebotome', 'Culicoide'];
  const now       = new Date();
  const debut7j   = new Date(now - 7  * 86400000);
  const debut30j  = new Date(now - 30 * 86400000);
  const debutJour = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const [
    saisies7j, saisies30j, derniereAction,
    totalMoustiques, totalTiques, totalPuces, totalPhlebotomes, totalCulicoides,
    nbAujourdHui, nbSemaine, nbMois,
  ] = await Promise.all([
    // Créations de spécimens par userId sur 7j
    prisma.auditLog.groupBy({
      by: ['userId'],
      _count: { id: true },
      where: { action: 'CREATE', entity: { in: SPECIMEN_ENTITIES }, createdAt: { gte: debut7j }, userId: { not: null } },
    }),
    // Créations de spécimens par userId sur 30j
    prisma.auditLog.groupBy({
      by: ['userId'],
      _count: { id: true },
      where: { action: 'CREATE', entity: { in: SPECIMEN_ENTITIES }, createdAt: { gte: debut30j }, userId: { not: null } },
    }),
    // Dernière action toutes entités confondues
    prisma.auditLog.groupBy({
      by: ['userId'],
      _max: { createdAt: true },
      where: { userId: { not: null } },
    }),
    // Totaux spécimens (somme nombre)
    prisma.moustique.aggregate({ _sum: { nombre: true } }),
    prisma.tique.aggregate({ _sum:    { nombre: true } }),
    prisma.puce.aggregate({ _sum:     { nombre: true } }),
    prisma.phlebotome.aggregate({ _sum: { nombre: true } }),
    prisma.culicoide.aggregate({ _sum: { nombre: true } }),
    // Spécimens créés aujourd'hui / semaine / mois (audit_logs)
    prisma.auditLog.count({ where: { action: 'CREATE', entity: { in: SPECIMEN_ENTITIES }, createdAt: { gte: debutJour } } }),
    prisma.auditLog.count({ where: { action: 'CREATE', entity: { in: SPECIMEN_ENTITIES }, createdAt: { gte: debut7j  } } }),
    prisma.auditLog.count({ where: { action: 'CREATE', entity: { in: SPECIMEN_ENTITIES }, createdAt: { gte: debut30j } } }),
  ]);

  // Enrichissement avec infos utilisateur
  const userIds = [...new Set([
    ...saisies30j.map(s => s.userId),
    ...derniereAction.map(s => s.userId),
  ])].filter(Boolean);

  const users = userIds.length > 0
    ? await prisma.user.findMany({
        where:  { id: { in: userIds } },
        select: { id: true, nom: true, prenom: true, role: true, actif: true },
      })
    : [];

  const s7Map  = Object.fromEntries(saisies7j.map(s => [s.userId,       s._count.id]));
  const s30Map = Object.fromEntries(saisies30j.map(s => [s.userId,      s._count.id]));
  const daMap  = Object.fromEntries(derniereAction.map(s => [s.userId,  s._max.createdAt]));

  const parUtilisateur = users
    .map(u => ({
      user:          u,
      saisies7j:     s7Map[u.id]  ?? 0,
      saisies30j:    s30Map[u.id] ?? 0,
      derniereAction: daMap[u.id] ?? null,
    }))
    .sort((a, b) => b.saisies30j - a.saisies30j);

  return res.json({
    parUtilisateur,
    totauxSpecimens: {
      moustique: Number(totalMoustiques._sum.nombre ?? 0),
      tique:     Number(totalTiques._sum.nombre     ?? 0),
      puce:      Number(totalPuces._sum.nombre      ?? 0),
      phlebotome: Number(totalPhlebotomes._sum.nombre ?? 0),
      culicoide:  Number(totalCulicoides._sum.nombre  ?? 0),
    },
    saisiesRecentes: {
      aujourdhui: nbAujourdHui,
      semaine:    nbSemaine,
      mois:       nbMois,
    },
  });
};

module.exports = { getStats, getAdminStats };
