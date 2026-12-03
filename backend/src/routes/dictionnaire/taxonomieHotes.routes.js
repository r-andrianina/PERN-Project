// backend/src/routes/dictionnaire/taxonomieHotes.routes.js
const express = require('express');
const router  = express.Router();
const ctrl    = require('../../controllers/taxonomieHotes.controller');
const { verifyToken, requirePermission } = require('../../middlewares/auth.middleware');
const asyncHandler = require('../../middlewares/asyncHandler');
const { validate } = require('../../middlewares/validate');
const schema = require('../../schemas/taxonomieHotes.schema');

router.use(verifyToken);

router.get('/tree',  asyncHandler(ctrl.tree));
router.get('/',      asyncHandler(ctrl.list));
router.get('/:id',   asyncHandler(ctrl.getOne));

router.post('/',                    requirePermission('dictionnaire.gerer'), validate(schema.createTaxonomieHote), asyncHandler(ctrl.create));
router.put('/:id',                  requirePermission('dictionnaire.gerer'), validate(schema.updateTaxonomieHote), asyncHandler(ctrl.update));
router.patch('/:id/activer',        requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.activer));
router.patch('/:id/desactiver',     requirePermission('dictionnaire.gerer'), asyncHandler(ctrl.desactiver));
router.delete('/:id',               requirePermission('donnees.supprimer'),        asyncHandler(ctrl.remove));

module.exports = router;
