// backend/src/routes/dictionnaire/_simple.routes.js
// Fabrique de routes pour les référentiels plats (CRUD + actif).

const express = require('express');
const { verifyToken, requirePermission } = require('../../middlewares/auth.middleware');
const asyncHandler = require('../../middlewares/asyncHandler');

function buildSimpleRouter(ctrl) {
  const router = express.Router();
  router.use(verifyToken);

  router.get('/',     asyncHandler(ctrl.list));
  router.get('/:id',  asyncHandler(ctrl.getOne));

  router.post('/',                requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.create));
  router.put('/:id',              requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.update));
  router.patch('/:id/activer',    requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.activer));
  router.patch('/:id/desactiver', requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.desactiver));
  router.delete('/:id',           requirePermission('donnees.supprimer'),        asyncHandler(ctrl.remove));

  return router;
}

module.exports = { buildSimpleRouter };
