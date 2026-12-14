// backend/src/routes/specimens/puces.routes.js

const express      = require('express');
const router       = express.Router();
const ctrl         = require('../../controllers/puces.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

router.use(verifyToken);
router.use(checkSpecimenAccess('puce'));

router.get('/export', requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',       asyncHandler(ctrl.listPuces));
router.get('/:id',    asyncHandler(ctrl.getPuce));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsPuce));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsPuce));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createPuce), asyncHandler(ctrl.createPuce));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updatePuce), asyncHandler(ctrl.updatePuce));
// '/bulk' avant '/:id', sinon « bulk » serait pris pour un identifiant.
router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeletePuces));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deletePuce));

module.exports = router;
