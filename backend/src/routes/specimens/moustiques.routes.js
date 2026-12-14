// backend/src/routes/specimens/moustiques.routes.js

const express      = require('express');
const router       = express.Router();
const ctrl         = require('../../controllers/moustiques.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

router.use(verifyToken);
router.use(checkSpecimenAccess('moustique'));

router.get('/export',  requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',        asyncHandler(ctrl.listMoustiques));
router.get('/:id',     asyncHandler(ctrl.getMoustique));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsMoustique));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsMoustique));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createMoustique), asyncHandler(ctrl.createMoustique));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updateMoustique), asyncHandler(ctrl.updateMoustique));

router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeleteMoustiques));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deleteMoustique));

module.exports = router;
