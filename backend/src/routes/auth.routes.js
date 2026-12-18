// backend/src/routes/auth.routes.js

const express      = require('express');
const router       = express.Router();
const authCtrl     = require('../controllers/auth.controller');
const mdpCtrl      = require('../controllers/motDePasse.controller');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');
const { validate } = require('../middlewares/validate');
const asyncHandler = require('../middlewares/asyncHandler');
const schema       = require('../schemas/auth.schema');
const { loginLimiter, loginIpLimiter, publicLimiter, reinitLimiter, lienLimiter } = require('../middlewares/rateLimiter');

// ── Publiques ─────────────────────────────────────────────────
router.post('/register', publicLimiter, validate(schema.register), asyncHandler(authCtrl.register));
// Ordre voulu : le quota par compte d'abord. Un utilisateur bloqué qui
// insiste est arrêté là, sans consommer le plafond partagé par son bureau.
router.post('/login',    loginLimiter, loginIpLimiter, validate(schema.login), asyncHandler(authCtrl.login));

// Mot de passe par lien à usage unique (cf. motDePasse.controller.js)
router.post('/mot-de-passe-oublie',          reinitLimiter, validate(schema.demandeReinit), asyncHandler(mdpCtrl.demander));
router.post('/lien-mot-de-passe/verifier',  lienLimiter,   validate(schema.verifierLien),  asyncHandler(mdpCtrl.verifierLien));
router.post('/lien-mot-de-passe/utiliser',  lienLimiter,   validate(schema.utiliserLien),  asyncHandler(mdpCtrl.utiliserLien));

// ── Authentifiées ─────────────────────────────────────────────
router.post('/logout', authCtrl.logout);
router.get('/me', verifyToken, asyncHandler(authCtrl.me));
// Prolonge la session : verifyToken refait les contrôles de révocation
// (compte actif, mot de passe inchangé) avant d'émettre un nouveau jeton.
router.post('/refresh', verifyToken, asyncHandler(authCtrl.refresh));
router.patch('/me/password', verifyToken, validate(schema.changePassword), asyncHandler(authCtrl.changePassword));

// ── Admin ─────────────────────────────────────────────────────
// Superviseur+ peut lister les utilisateurs (pour le picker d'ajout de membres)
router.get('/users',    verifyToken, requirePermission('utilisateurs.lister'), asyncHandler(authCtrl.listUsers));
router.post('/users',   verifyToken, requirePermission('administration'), validate(schema.createUser),   asyncHandler(authCtrl.createUser));
router.put('/users/:id',verifyToken, requirePermission('administration'), validate(schema.updateUser),   asyncHandler(authCtrl.updateUser));
router.delete('/users/:id', verifyToken, requirePermission('administration'), asyncHandler(authCtrl.deleteUser));

router.patch('/users/:id/activate',       verifyToken, requirePermission('administration'), validate(schema.activateUser),    asyncHandler(authCtrl.activateUser));
router.put('/users/:id/projets',         verifyToken, requirePermission('administration'), validate(schema.updateProjets),  asyncHandler(authCtrl.updateProjets));
router.patch('/users/:id/specimens',      verifyToken, requirePermission('administration'), validate(schema.updateSpecimens), asyncHandler(authCtrl.updateSpecimenAccess));
// Remplace l'ancien PATCH /users/:id/reset-password, où l'admin tapait le
// nouveau mot de passe lui-même (supprimé le 2026-12-02).
router.post('/users/:id/lien-mot-de-passe', verifyToken, requirePermission('administration'), asyncHandler(mdpCtrl.genererLien));
router.get('/users/demandes-reinit',        verifyToken, requirePermission('administration'), asyncHandler(mdpCtrl.listerDemandes));

// Présence & gestion de session (superviseur+ peut consulter)
router.get('/users/presence',         verifyToken, requirePermission('administration'), asyncHandler(authCtrl.getPresence));
router.delete('/users/:id/session',   verifyToken, requirePermission('administration'), asyncHandler(authCtrl.kickUser));

module.exports = router;
