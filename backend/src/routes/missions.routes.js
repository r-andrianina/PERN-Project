const express      = require('express');
const router       = express.Router();
const ctrl         = require('../controllers/missions.controller');
const asyncHandler = require('../middlewares/asyncHandler');
const { validate } = require('../middlewares/validate');
const schema       = require('../schemas/missions.schema');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');

router.use(verifyToken);

router.get('/',    asyncHandler(ctrl.listMissions));
router.get('/:id', asyncHandler(ctrl.getMission));

router.post('/',    requirePermission('terrain.gerer'), validate(schema.createMission), asyncHandler(ctrl.createMission));
router.put('/:id',  requirePermission('terrain.gerer'), validate(schema.updateMission), asyncHandler(ctrl.updateMission));

router.delete('/:id', requirePermission('donnees.supprimer'), asyncHandler(ctrl.deleteMission));

module.exports = router;
