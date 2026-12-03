const express      = require('express');
const router       = express.Router();
const ctrl         = require('../controllers/methodes.controller');
const asyncHandler = require('../middlewares/asyncHandler');
const { validate } = require('../middlewares/validate');
const schema       = require('../schemas/methodes.schema');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');

router.use(verifyToken);

router.get('/',                        asyncHandler(ctrl.listMethodes));
router.get('/:id/preview-id-terrain',  asyncHandler(ctrl.previewIdTerrain));
router.get('/:id/preview-hote-id',     asyncHandler(ctrl.previewHoteId));
router.get('/:id',                     asyncHandler(ctrl.getMethode));

router.post('/',    requirePermission('specimens.saisir'), validate(schema.createMethode), asyncHandler(ctrl.createMethode));
router.put('/:id',  requirePermission('specimens.saisir'), validate(schema.updateMethode), asyncHandler(ctrl.updateMethode));

router.delete('/:id', requirePermission('donnees.supprimer'), asyncHandler(ctrl.deleteMethode));

module.exports = router;
