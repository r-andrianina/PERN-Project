const express      = require('express');
const router       = express.Router();
const ctrl         = require('../../controllers/autresSpecimens.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/autresSpecimens.schema');

router.use(verifyToken);
router.use(checkSpecimenAccess('autre'));

router.get('/',    asyncHandler(ctrl.listAutresSpecimens));
router.get('/:id', asyncHandler(ctrl.getAutreSpecimen));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createAutreSpecimen), asyncHandler(ctrl.createAutreSpecimen));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updateAutreSpecimen), asyncHandler(ctrl.updateAutreSpecimen));
router.delete('/:id', requirePermission('donnees.supprimer'),      asyncHandler(ctrl.deleteAutreSpecimen));

module.exports = router;
