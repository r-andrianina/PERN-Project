const express      = require('express');
const router       = express.Router();
const ctrl         = require('../controllers/pools.controller');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');
const asyncHandler = require('../middlewares/asyncHandler');
const { validate }  = require('../middlewares/validate');
const schema        = require('../schemas/pools.schema');

router.use(verifyToken);

router.get('/',    asyncHandler(ctrl.list));
router.get('/:id', asyncHandler(ctrl.getOne));

router.post('/', requirePermission('labo.saisir'), validate(schema.createPool), asyncHandler(ctrl.create));

router.delete('/:id', requirePermission('donnees.supprimer'), asyncHandler(ctrl.remove));

module.exports = router;
