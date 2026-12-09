// backend/src/routes/specimens/puces.routes.js

const express      = require('express');
const router       = express.Router();
const multer       = require('multer');
const path         = require('path');
const AppError     = require('../../utils/AppError');
const { MAX_FICHIER_OCTETS } = require('../../utils/excelGuards');
const ctrl         = require('../../controllers/puces.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

// Même politique d'upload que /api/v1/import (cf. import.routes.js) : le
// `mimetype` est déclaré par le client, donc non fiable — le contrôle réel est
// la signature du contenu, faite dans le contrôleur (utils/excelGuards.js).
// L'ancien filtre acceptait aussi text/csv alors que le contrôleur ne sait lire
// que du .xlsx : un CSV échouait plus loin, en 500 opaque.
const upload = multer({
  storage: multer.memoryStorage(),
  limits:  { fileSize: MAX_FICHIER_OCTETS, files: 1, fields: 10 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname ?? '').toLowerCase();
    if (ext !== '.xlsx') {
      return cb(AppError.badRequest(
        `Format non accepté ("${ext || 'sans extension'}") — déposez un fichier .xlsx.`,
      ));
    }
    return cb(null, true);
  },
});

// Annonce la limite à l'error handler, qui peut alors nommer la taille réelle.
const annonceLimite = (req, res, next) => { req.uploadMaxBytes = MAX_FICHIER_OCTETS; next(); };

router.use(verifyToken);
router.use(checkSpecimenAccess('puce'));

router.get('/export', requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',       asyncHandler(ctrl.listPuces));
router.get('/:id',    asyncHandler(ctrl.getPuce));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsPuce));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsPuce));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createPuce), asyncHandler(ctrl.createPuce));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updatePuce), asyncHandler(ctrl.updatePuce));
router.post('/import', requirePermission('donnees.importer'), annonceLimite, upload.single('file'), asyncHandler(ctrl.importExcel));
// '/bulk' avant '/:id', sinon « bulk » serait pris pour un identifiant.
router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeletePuces));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deletePuce));

module.exports = router;
