// backend/src/config/rbac.js
// Source de vérité UNIQUE de la configuration RBAC (F2).
//
// Consommée côté backend par le middleware d'auth, les schémas Zod (enums
// role/spécimens) et l'utilitaire de cloisonnement projet, et exposée au
// frontend via GET /api/v1/rbac/config. Objectif : supprimer la duplication
// back/front qui a déjà provoqué un bug (blocage du superviseur, carte de rôles
// obsolète sans « superviseur »).
//
// Rôles réorganisés le 2026-12-03 autour de quatre métiers. Les codes en base
// ne changent pas (pas de migration de l'enum Role) ; seuls les libellés et
// les droits suivent :
//   admin       → Administrateur
//   chercheur   → Gestionnaire de données (import, export, dictionnaires,
//                 projets/missions, validation labo ; voit tous les projets)
//   technicien  → Opérateur de saisie (spécimens, hôtes, méthodes, rangement,
//                 manipulations labo ; ses projets seulement)
//   lecteur     → Visiteur (consultation, statistiques, carte ; ni
//                 exploration, ni import, ni export)
//   superviseur → ancien rôle, plus proposé : traité comme un gestionnaire.

// Hiérarchie des rôles, du plus faible au plus fort. L'ORDRE du tableau définit
// les niveaux (index 0 → niveau 1). Conservée pour l'enum et le tri ; les
// droits passent désormais par PERMISSIONS ci-dessous.
const ROLE_ORDER = ['lecteur', 'technicien', 'chercheur', 'superviseur', 'admin'];

// { lecteur:1, technicien:2, chercheur:3, superviseur:4, admin:5 }
const ROLE_LEVELS = Object.fromEntries(ROLE_ORDER.map((r, i) => [r, i + 1]));

// Rôles proposés à la création / modification d'un compte.
const ROLES_ATTRIBUABLES = ['admin', 'chercheur', 'technicien', 'lecteur'];

// Rôles qui bypassent le cloisonnement (projets + accès par type de spécimen).
// Le gestionnaire de données suit toutes les missions : il voit tout.
const BYPASS_ROLES = ['admin', 'superviseur', 'chercheur'];

// Types de spécimens gérés (specimensAutorises + validation).
const SPECIMEN_TYPES = ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide', 'autre'];

// Accès spécimen par défaut à la création d'un utilisateur.
const DEFAULT_SPECIMEN_ACCESS = ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide'];

const ADMIN   = ['admin'];
const GESTION = ['admin', 'superviseur', 'chercheur'];
const SAISIE  = [...GESTION, 'technicien'];

// Qui peut faire quoi. Les routes demandent une PERMISSION, jamais un rôle :
// `requirePermission('donnees.exporter')` côté serveur, `peut(...)` côté écran,
// lus tous deux dans cette table. Une permission inconnue fait échouer le
// démarrage (cf. auth.middleware) plutôt que de refuser en silence.
const PERMISSIONS = {
  'specimens.saisir':   SAISIE,   // spécimens, hôtes, méthodes, rangement
  'labo.saisir':        SAISIE,   // manipulations, pools, fichiers
  'donnees.explorer':   SAISIE,   // exploration multi-critères
  'labo.valider':       GESTION,
  'terrain.gerer':      GESTION,  // projets, missions, localités
  'projets.membres':    GESTION,
  'dictionnaire.gerer': GESTION,
  'donnees.importer':   GESTION,
  'donnees.exporter':   GESTION,
  'utilisateurs.lister': GESTION, // choix des membres d'un projet
  'activite.suivre':    SAISIE,   // centre de notifications (flux d'activité, cf. utils/activiteScope.js)
  'donnees.supprimer':  ADMIN,
  'administration':     ADMIN,    // comptes, présence, journal d'audit
};

const peut = (role, permission) => (PERMISSIONS[permission] || []).includes(role);

module.exports = {
  ROLE_ORDER,
  ROLE_LEVELS,
  ROLES_ATTRIBUABLES,
  BYPASS_ROLES,
  SPECIMEN_TYPES,
  DEFAULT_SPECIMEN_ACCESS,
  PERMISSIONS,
  peut,
};
