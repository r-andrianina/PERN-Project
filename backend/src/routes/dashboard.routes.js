const express      = require('express');
const router       = express.Router();
const ctrl         = require('../controllers/dashboard.controller');
const asyncHandler = require('../middlewares/asyncHandler');
const { verifyToken, requirePermission } = require('../middlewares/auth.middleware');

router.use(verifyToken);
router.get('/stats',       asyncHandler(ctrl.getStats));
router.get('/admin-stats', requirePermission('administration'), asyncHandler(ctrl.getAdminStats));

module.exports = router;
