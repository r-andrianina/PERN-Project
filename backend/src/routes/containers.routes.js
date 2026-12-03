const express      = require('express');
const router       = express.Router();
const ctrl         = require('../controllers/containers.controller');
const asyncHandler = require('../middlewares/asyncHandler');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');
const { validate }  = require('../middlewares/validate');
const schema        = require('../schemas/containers.schema');

router.use(verifyToken);

router.get('/',    asyncHandler(ctrl.list));
router.get('/:id', asyncHandler(ctrl.getOne));

router.post('/',    requirePermission('specimens.saisir'), validate(schema.createContainer), asyncHandler(ctrl.create));
router.put('/:id',  requirePermission('specimens.saisir'),  validate(schema.updateContainer), asyncHandler(ctrl.update));
router.delete('/:id', requirePermission('donnees.supprimer'),    asyncHandler(ctrl.remove));

module.exports = router;
