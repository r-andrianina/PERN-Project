// backend/src/routes/auth.routes.js

const express      = require('express');
const router       = express.Router();
const authCtrl     = require('../controllers/auth.controller');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');
const { validate } = require('../middlewares/validate');
const asyncHandler = require('../middlewares/asyncHandler');
const schema       = require('../schemas/auth.schema');
const { loginLimiter, loginIpLimiter, publicLimiter } = require('../middlewares/rateLimiter');

// ── Publiques ─────────────────────────────────────────────────
router.post('/register', publicLimiter, validate(schema.register), asyncHandler(authCtrl.register));
// Ordre voulu : le quota par compte d'abord. Un utilisateur bloqué qui
// insiste est arrêté là, sans consommer le plafond partagé par son bureau.
router.post('/login',    loginLimiter, loginIpLimiter, validate(schema.login), asyncHandler(authCtrl.login));

// ── Authentifiées ─────────────────────────────────────────────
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
router.patch('/users/:id/specimens',      verifyToken, requirePermission('administration'), validate(schema.updateSpecimens), asyncHandler(authCtrl.updateSpecimenAccess));
router.patch('/users/:id/reset-password', verifyToken, requirePermission('administration'), validate(schema.resetPassword),   asyncHandler(authCtrl.resetPassword));

// Présence & gestion de session (superviseur+ peut consulter)
router.get('/users/presence',         verifyToken, requirePermission('administration'), asyncHandler(authCtrl.getPresence));
router.delete('/users/:id/session',   verifyToken, requirePermission('administration'), asyncHandler(authCtrl.kickUser));

module.exports = router;
