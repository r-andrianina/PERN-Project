// backend/src/routes/specimens/culicoides.routes.js
// Culicoides — table propre depuis le 2026-12-04, mêmes routes que les
// phlébotomes (cf. phlebotomes.routes.js).

const express      = require('express');
const router       = express.Router();
const prisma       = require('../../config/prisma');
const AppError     = require('../../utils/AppError');
const ctrl         = require('../../controllers/culicoides.controller');
const { verifyToken, checkSpecimenAccess, requirePermission } = require('../../middlewares/auth.middleware');
const { validate } = require('../../middlewares/validate');
const asyncHandler = require('../../middlewares/asyncHandler');
const schema       = require('../../schemas/specimens.schema');

// Mise à jour : le statut abdominal ne concerne que les femelles. Le schéma ne
// voit que les champs envoyés ; la règle se vérifie donc contre la fiche
// existante (passer en « mâle » une femelle gorgée, sans effacer l'état).
const statutAbdominalFemelle = asyncHandler(async (req, res, next) => {
  const avant = await prisma.culicoide.findUnique({
    where: { id: parseInt(req.params.id) }, select: { sexe: true, statutAbdominal: true },
  });
  if (!avant) return next(); // le contrôleur rendra le 404
  const sexe = req.body.sexe ?? avant.sexe;
  const etat = req.body.statutAbdominal !== undefined ? req.body.statutAbdominal : avant.statutAbdominal;
  if (sexe === 'M' && etat) throw AppError.badRequest(schema.MSG_STATUT_MALE);
  return next();
});

router.use(verifyToken);
router.use(checkSpecimenAccess('culicoide'));

router.get('/export', requirePermission('donnees.exporter'), asyncHandler(ctrl.exportExcel));
router.get('/',       asyncHandler(ctrl.listCulicoides));
router.get('/:id',    asyncHandler(ctrl.getCulicoide));
router.get('/:id/mouvements', asyncHandler(ctrl.mouvementsCulicoide));
router.get('/:id/determinations', asyncHandler(ctrl.determinationsCulicoide));

router.post('/',   requirePermission('specimens.saisir'), validate(schema.createCulicoide), asyncHandler(ctrl.createCulicoide));
router.put('/:id', requirePermission('specimens.saisir'), validate(schema.updateCulicoide), statutAbdominalFemelle, asyncHandler(ctrl.updateCulicoide));
// '/bulk' avant '/:id', sinon « bulk » serait pris pour un identifiant.
router.delete('/bulk', requirePermission('donnees.supprimer'), asyncHandler(ctrl.bulkDeleteCulicoides));
router.delete('/:id',  requirePermission('donnees.supprimer'), asyncHandler(ctrl.deleteCulicoide));

module.exports = router;
