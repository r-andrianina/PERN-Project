// backend/src/routes/recherche.routes.js
const express = require('express');
const router  = express.Router();
const ctrl    = require('../controllers/recherche.controller');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');
const asyncHandler = require('../middlewares/asyncHandler');
const { searchLimiter, exportLimiter } = require('../middlewares/rateLimiter');

router.use(verifyToken);

router.get('/specimens',        requirePermission('donnees.explorer'), searchLimiter, asyncHandler(ctrl.search));
router.get('/specimens/export', requirePermission('donnees.exporter'), exportLimiter, asyncHandler(ctrl.exportExcel));
// Formats d'export par projet (VectorGrid…) proposés dans le menu d'export.
router.get('/formats-export',   requirePermission('donnees.exporter'), asyncHandler(ctrl.formatsExport));

module.exports = router;
