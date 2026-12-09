// backend/src/utils/fokontanyGeo.js
//
// La table PostGIS `fokontany_geo` (contours des fokontany) n'est créée par
// AUCUNE migration : elle est chargée à part depuis le shapefile (commande
// /import-geo). Audit du 2026-12-09 : absente de la base de dev, la recherche
// du fokontany à partir des coordonnées échouait en 500 sans explication.
// On vérifie donc sa présence au démarrage (avertissement) et avant chaque
// recherche (message clair au lieu d'une erreur).

const prisma = require('../config/prisma');

const MESSAGE_ABSENTE =
  'Les contours des fokontany ne sont pas chargés sur ce serveur (table fokontany_geo absente) : '
  + 'saisissez région, district, commune et fokontany à la main, ou demandez à un administrateur '
  + 'd\'importer le shapefile.';

// Seule la présence est mémorisée : une table chargée après le démarrage est
// prise en compte à la recherche suivante, sans redémarrer.
let presente = false;

async function fokontanyGeoPresente() {
  if (presente) return true;
  const [{ existe }] = await prisma.$queryRawUnsafe(
    'SELECT to_regclass(\'public.fokontany_geo\') IS NOT NULL AS existe',
  );
  presente = existe === true;
  return presente;
}

// Appelé au démarrage du serveur : n'empêche jamais le démarrage.
async function verifierFokontanyGeo(log = console) {
  try {
    if (await fokontanyGeoPresente()) return true;
    log.warn(`⚠️  ${MESSAGE_ABSENTE}`);
  } catch (err) {
    log.warn(`⚠️  Vérification de la table fokontany_geo impossible : ${err.message}`);
  }
  return false;
}

module.exports = { fokontanyGeoPresente, verifierFokontanyGeo, MESSAGE_ABSENTE };
