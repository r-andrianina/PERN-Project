// backend/src/controllers/typesMethode.controller.js
const { createReferentielController } = require('./_referentielFactory');
const prisma = require('../config/prisma');

// Un type qui passe de « ponctuel » à « nocturne » (ou l'inverse) change la
// date de pose de toutes ses méthodes : veille ou jour même de la collecte
// (cf. utils/nuitPiege.js). La date de collecte, elle, ne bouge pas.
const recalculerPoses = async (avant, apres) => {
  if (avant.nocturne === apres.nocturne) return;
  const decalage = apres.nocturne ? '1 day' : '0 day';
  await prisma.$executeRaw`
    UPDATE methodes_collecte
    SET date_pose = date_releve - CAST(${decalage} AS INTERVAL)
    WHERE type_methode_id = ${apres.id} AND date_releve IS NOT NULL`;
};

module.exports = createReferentielController({
  entity:   'TypeMethodeCollecte',
  delegate: 'typeMethodeCollecte',
  fields:   ['code', 'nom', 'description', 'requiresTrancheHoraire', 'nocturne'],
  required: ['code', 'nom'],
  uniqueField: 'code',
  relationsCount: { methodes: true },
  label: 'Type de méthode',
  apresMiseAJour: recalculerPoses,
});
