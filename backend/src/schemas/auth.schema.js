const { z } = require('zod');
const { ROLE_ORDER, ROLES_ATTRIBUABLES, SPECIMEN_TYPES, DEFAULT_SPECIMEN_ACCESS } = require('../config/rbac'); // source unique (F2)

const emailStr    = z.string().email('Format email invalide').toLowerCase();
// Politique renforcée (2026-08-17) : 8 → 10 caractères + au moins une lettre
// et un chiffre — complexité minimale sans exiger de symbole (friction/valeur
// marginale plus faible qu'un gain de longueur, cf. recommandations NIST).
const passwordStr = z.string()
  .min(10, 'Le mot de passe doit contenir au moins 10 caractères')
  .regex(/[a-zA-Z]/, 'Le mot de passe doit contenir au moins une lettre')
  .regex(/[0-9]/,     'Le mot de passe doit contenir au moins un chiffre');
const roleEnum    = z.enum(ROLE_ORDER);
// Un nouveau compte ne reçoit qu'un des quatre rôles actuels : « superviseur »
// n'est plus attribué (cf. config/rbac.js). La modification accepte encore
// l'ancien code pour qu'un compte existant puisse être édité sans changer de rôle.
const roleAttribuable = z.enum(ROLES_ATTRIBUABLES);
const specimensEnum = z.array(z.enum(SPECIMEN_TYPES));

const login = z.object({
  email:    emailStr,
  password: z.string().min(1, 'Mot de passe requis'),
});

const register = z.object({
  // .trim() AVANT .min() : sinon un nom fait uniquement d'espaces passerait
  // min(1) (longueur brute > 0) puis serait tronqué à '' — nom vide en base.
  nom:      z.string().trim().min(1, 'Nom requis').max(100),
  prenom:   z.string().trim().min(1, 'Prenom requis').max(100),
  email:    emailStr,
  password: passwordStr,
});

const createUser = z.object({
  nom:               z.string().trim().min(1).max(100),
  prenom:            z.string().trim().min(1).max(100),
  email:             emailStr,
  // Facultatif : absent, le compte reçoit un lien d'activation (2026-12-02).
  password:          passwordStr.optional(),
  role:              roleAttribuable.default('lecteur'),
  actif:             z.boolean().default(true),
  specimensAutorises: specimensEnum.default(DEFAULT_SPECIMEN_ACCESS),
});

const updateUser = z.object({
  nom:    z.string().trim().min(1).max(100).optional(),
  prenom: z.string().trim().min(1).max(100).optional(),
  email:  emailStr.optional(),
  role:   roleEnum.optional(),
}).refine((d) => Object.values(d).some((v) => v !== undefined), {
  message: 'Aucune modification fournie',
});

const activateUser = z.object({
  actif: z.boolean().optional(),
  role:  roleEnum.optional(),
}).refine((d) => d.actif !== undefined || d.role !== undefined, {
  message: 'actif ou role requis',
});

const updateSpecimens = z.object({
  specimensAutorises: specimensEnum,
});

// Projets d'un compte cloisonné (2026-12-17) : la liste COMPLÈTE, qui
// remplace l'ancienne. Un tableau vide retire l'utilisateur de tous ses projets.
const updateProjets = z.object({
  projetIds: z.array(z.number().int().positive()).max(1000),
});

const changePassword = z.object({
  currentPassword: z.string().min(1, 'Mot de passe actuel requis'),
  newPassword:     passwordStr,
});

// Mot de passe par lien à usage unique (2026-12-02).
const demandeReinit = z.object({ email: emailStr });
const verifierLien  = z.object({ code: z.string().min(20).max(100) });
const utiliserLien  = z.object({ code: z.string().min(20).max(100), password: passwordStr });

module.exports = {
  login, register, createUser, updateUser, activateUser, updateSpecimens, updateProjets, changePassword,
  demandeReinit, verifierLien, utiliserLien,
};
