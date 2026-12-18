// frontend/src/lib/roles.js
// Utilitaires de rôles côté client. La hiérarchie (niveaux + bypass) est
// HYDRATÉE au démarrage depuis le backend via GET /api/v1/rbac/config
// (source de vérité unique, F2) ; les valeurs ci-dessous ne servent que de
// repli avant hydratation ou si l'endpoint est injoignable.

// Repli statique — doit rester aligné sur backend/src/config/rbac.js.
const DEFAULT_ROLE_LEVELS = {
  admin:       5,
  superviseur: 4,
  chercheur:   3,
  technicien:  2,
  lecteur:     1,
};
const DEFAULT_BYPASS_ROLES = ['admin', 'superviseur', 'chercheur'];

// Rôles proposés à la création d'un compte (2026-12-03) : « superviseur »
// n'est plus attribué, les comptes existants gardent les droits d'un
// gestionnaire de données.
const DEFAULT_ROLES_ATTRIBUABLES = ['admin', 'chercheur', 'technicien', 'lecteur'];

// Matrice des droits — repli de backend/src/config/rbac.js PERMISSIONS, qui
// fait foi et remplace ces valeurs à l'hydratation.
const ADMIN   = ['admin'];
const GESTION = ['admin', 'superviseur', 'chercheur'];
const SAISIE  = [...GESTION, 'technicien'];
const DEFAULT_PERMISSIONS = {
  'specimens.saisir':    SAISIE,
  'labo.saisir':         SAISIE,
  'donnees.explorer':    SAISIE,
  'labo.valider':        GESTION,
  'terrain.gerer':       GESTION,
  'projets.membres':     GESTION,
  'dictionnaire.gerer':  GESTION,
  'donnees.importer':    GESTION,
  'donnees.exporter':    GESTION,
  'utilisateurs.lister': GESTION,
  'activite.suivre':     SAISIE,
  'donnees.supprimer':   ADMIN,
  'administration':      ADMIN,
};

// État courant, remplacé par hydrateRbac() une fois la config backend reçue.
let roleLevels  = { ...DEFAULT_ROLE_LEVELS };
let bypassRoles = [...DEFAULT_BYPASS_ROLES];
let permissions = { ...DEFAULT_PERMISSIONS };
let rolesAttribuables = [...DEFAULT_ROLES_ATTRIBUABLES];

/** Alimente la config RBAC depuis le backend (F2). Repli conservé si absent. */
export const hydrateRbac = (config) => {
  if (config?.roleLevels && Object.keys(config.roleLevels).length) {
    roleLevels = config.roleLevels;
    // Dérive-t-on du repli ? Signale la dérive en dev (diagnostic F2).
    if (import.meta.env.DEV) {
      const drift = Object.keys(DEFAULT_ROLE_LEVELS).some(
        (r) => DEFAULT_ROLE_LEVELS[r] !== roleLevels[r]
      );
      if (drift) console.warn('[rbac] la hiérarchie de rôles backend diffère du repli frontend — mettez à jour DEFAULT_ROLE_LEVELS dans lib/roles.js');
    }
  }
  if (Array.isArray(config?.bypassRoles) && config.bypassRoles.length) {
    bypassRoles = config.bypassRoles;
  }
  if (config?.permissions && Object.keys(config.permissions).length) {
    permissions = config.permissions;
  }
  if (Array.isArray(config?.rolesAttribuables) && config.rolesAttribuables.length) {
    rolesAttribuables = config.rolesAttribuables;
  }
};

/** Niveaux courants (lecture seule) — surtout utile pour le debug. */
export const getRoleLevels = () => ({ ...roleLevels });

/** Retourne true si userRole >= minRole dans la hiérarchie. */
export const hasMinRole = (userRole, minRole) =>
  (roleLevels[userRole] ?? 0) >= (roleLevels[minRole] ?? 0);

/**
 * Le rôle détient-il la permission ? Les écrans demandent une permission,
 * jamais un rôle : la même table décide côté serveur (requirePermission).
 */
export const peut = (userRole, permission) => (permissions[permission] || []).includes(userRole);

/** Matrice courante { permission: [rôles] } — page « Rôles et droits ». */
export const getPermissions = () => ({ ...permissions });

/** Rôles proposés à la création / modification d'un compte. */
export const getRolesAttribuables = () => [...rolesAttribuables];

/** Administrateur et gestionnaires voient tout — bypass membership, specimen filter, etc. */
export const canBypass = (userRole) => bypassRoles.includes(userRole);

// Libellé/description d'un rôle, traduits selon la langue courante — appelés
// depuis le rendu d'un composant qui utilise déjà useT() (donc re-rendu au
// changement de langue) ; import tardif pour éviter un cycle i18n.js ↔ roles.js.
import { t as translate } from './i18n';
import useLangStore from '../store/languageStore';

export const roleLabel = (role) => translate(`roles.${role}.label`, useLangStore.getState().lang);
export const roleDescription = (role) => translate(`roles.${role}.description`, useLangStore.getState().lang);

export const ROLE_COLORS = {
  admin:       'bg-role-admin/10 text-role-admin border-role-admin/20',
  superviseur: 'bg-purple-100 text-purple-700 border-purple-200',
  chercheur:   'bg-role-chercheur/10 text-role-chercheur border-role-chercheur/20',
  technicien:  'bg-role-terrain/10 text-role-terrain border-role-terrain/20',
  lecteur:     'bg-surface-3 text-fg-muted border-border-strong',
};

export const ROLE_TONE = {
  admin:       'role-admin',
  superviseur: 'role-superviseur',
  chercheur:   'role-chercheur',
  technicien:  'role-terrain',
  lecteur:     'default',
};
