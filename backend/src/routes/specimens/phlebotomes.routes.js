// backend/src/routes/specimens/phlebotomes.routes.js
// Phlébotomes — table propre depuis le 2026-12-04, mêmes routes que les puces
// (sans import par méthode, que le frontend n'appelle pour aucun type).

const express      = require('express');
const router       = express.Router();
const prisma       = require('../../config/prisma');
const AppError     = require('../../utils/AppError');
const ctrl         = require('../../controllers/phlebotomes.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

// Mise à jour : l'état abdominal ne concerne que les femelles. Le schéma ne
// voit que les champs envoyés ; la règle se vérifie donc contre la fiche
// existante (passer en « mâle » une femelle gorgée, sans effacer l'état).
const etatAbdominalFemelle = asyncHandler(async (req, res, next) => {
  const avant = await prisma.phlebotome.findUnique({
    where: { id: parseInt(req.params.id) }, select: { sexe: true, etatAbdominal: true },
  });
  if (!avant) return next(); // le contrôleur rendra le 404
  const sexe = req.body.sexe ?? avant.sexe;
  const etat = req.body.etatAbdominal !== undefined ? req.body.etatAbdominal : avant.etatAbdominal;
  if (sexe === 'M' && etat) throw AppError.badRequest(schema.MSG_ETAT_MALE);
  return next();
});

router.use(verifyToken);
router.use(checkSpecimenAccess('phlebotome'));

router.get('/export', requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',       asyncHandler(ctrl.listPhlebotomes));
router.get('/:id',    asyncHandler(ctrl.getPhlebotome));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsPhlebotome));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsPhlebotome));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createPhlebotome), asyncHandler(ctrl.createPhlebotome));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updatePhlebotome), etatAbdominalFemelle, asyncHandler(ctrl.updatePhlebotome));
// '/bulk' avant '/:id', sinon « bulk » serait pris pour un identifiant.
router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeletePhlebotomes));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deletePhlebotome));

module.exports = router;
