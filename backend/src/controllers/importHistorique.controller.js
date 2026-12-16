// backend/src/controllers/importHistorique.controller.js
// Derniers imports Excel, pour la page d'import.
//
// Aucune table dédiée : l'import écrit déjà une entrée d'audit `ImportMoustiques`
// PAR MISSION touchée (fichier, empreinte, compteurs, forçage). Un import se
// reconstitue en regroupant ses entrées : elles sont écrites par un même
// `createMany` dans la transaction d'import, donc portent le même `createdAt`
// (now() PostgreSQL = début de transaction), le même auteur et la même empreinte.
//
// Limite connue : un import dont TOUTES les lignes ont été refusées n'écrit
// aucune entrée d'audit (rien n'a été créé), il n'apparaît donc pas ici.
//
// Visibilité : chacun voit ses propres imports ; superviseurs et admins voient
// ceux de tout le monde (mêmes rôles que le contournement du cloisonnement).

const prisma = require('../config/prisma');
const { BYPASS_ROLES } = require('../config/rbac');

const LIMITE_DEFAUT = 10;
const LIMITE_MAX    = 50;
// Un import touche rarement plus de quelques missions ; ce facteur borne la
// lecture d'entrées d'audit nécessaire pour reconstituer `limite` imports.
const ENTREES_PAR_IMPORT = 5;

// Entités d'audit écrites par les imports, et le type de spécimen de chacune.
// Les tiques (2026-12-02) ont la leur : leur garde anti-ré-import est distincte.
const TYPE_PAR_ENTITE = { ImportMoustiques: 'moustique', ImportTiques: 'tique', ImportPuces: 'puce' };

/**
 * Regroupe des entrées d'audit (triées du plus récent au plus ancien) en
 * imports. Pur : testé à part.
 */
function regrouperImports(entrees) {
  const parCle = new Map();
  for (const e of entrees) {
    const v   = e.newValues ?? {};
    const cle = `${e.userId ?? ''}|${new Date(e.createdAt).toISOString()}|${v.empreinte ?? e.id}`;
    if (!parCle.has(cle)) {
      parCle.set(cle, {
        date:          e.createdAt,
        type:          TYPE_PAR_ENTITE[e.entity] ?? 'moustique',
        auteur:        e.user ? `${e.user.prenom} ${e.user.nom}` : null,
        fichier:       v.fichier ?? null,
        // Compteurs du FICHIER, répétés à l'identique sur chaque entrée.
        lignesFichier: v.lignesFichier ?? null,
        ignorees:      v.ignorees ?? null,
        dureeSec:      v.dureeSec ?? null,
        force:         v.force === true,
        importes:      0,
        missions:      [],
      });
    }
    const imp = parCle.get(cle);
    imp.importes += Number(v.importes ?? 0);
    imp.missions.push({ id: e.entityId, ordreMission: v.ordreMission ?? null, importes: Number(v.importes ?? 0) });
  }
  return [...parCle.values()];
}

// GET /api/v1/import/historique?limit=10
const listerImports = async (req, res) => {
  const limite = Math.min(Math.max(Number(req.query.limit) || LIMITE_DEFAUT, 1), LIMITE_MAX);
  const tous   = BYPASS_ROLES.includes(req.user?.role);

  const entrees = await prisma.auditLog.findMany({
    where: {
      entity: { in: Object.keys(TYPE_PAR_ENTITE) },
      ...(tous ? {} : { userId: req.user.id }),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take:    limite * ENTREES_PAR_IMPORT + 1,
    select: {
      id: true, userId: true, entity: true, entityId: true, createdAt: true, newValues: true,
      user: { select: { nom: true, prenom: true } },
    },
  });

  const imports = regrouperImports(entrees);
  return res.json({
    items:   imports.slice(0, limite),
    // Approché : la lecture est bornée en ENTRÉES, pas en imports.
    plus:    imports.length > limite || entrees.length > limite * ENTREES_PAR_IMPORT,
    tous,
  });
};

module.exports = { listerImports, __test__: { regrouperImports } };
