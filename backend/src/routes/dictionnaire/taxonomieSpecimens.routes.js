// backend/src/routes/dictionnaire/taxonomieSpecimens.routes.js
const express = require('express');
const router  = express.Router();
const ctrl    = require('../../controllers/taxonomieSpecimens.controller');
const { verifyToken, requirePermission } = require('../../middlewares/auth.middleware');
const asyncHandler = require('../../middlewares/asyncHandler');
const { validate } = require('../../middlewares/validate');
const schema = require('../../schemas/taxonomieSpecimens.schema');

router.use(verifyToken);

router.get('/tree',  asyncHandler(ctrl.tree));
router.get('/',      asyncHandler(ctrl.list));
router.get('/:id',   asyncHandler(ctrl.getOne));

router.post('/',                    requirePermission('dictionnaire.gerer'), validate(schema.createTaxonomieSpecimen), asyncHandler(ctrl.create));
router.put('/:id',                  requirePermission('dictionnaire.gerer'), validate(schema.updateTaxonomieSpecimen), asyncHandler(ctrl.update));
router.patch('/:id/activer',        requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.activer));
router.patch('/:id/desactiver',     requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.desactiver));
router.delete('/:id',               requirePermission('donnees.supprimer'),        asyncHandler(ctrl.remove));

module.exports = router;
