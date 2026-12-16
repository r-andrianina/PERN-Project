const express      = require('express');
const router       = express.Router();
const ctrl         = require('../../controllers/tiques.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

router.use(verifyToken);
router.use(checkSpecimenAccess('tique'));

router.get('/export', requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',       asyncHandler(ctrl.listTiques));
router.get('/:id',    asyncHandler(ctrl.getTique));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsTique));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsTique));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createTique), asyncHandler(ctrl.createTique));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updateTique), asyncHandler(ctrl.updateTique));
// '/bulk' avant '/:id', sinon « bulk » serait pris pour un identifiant.
router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeleteTiques));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deleteTique));

module.exports = router;
