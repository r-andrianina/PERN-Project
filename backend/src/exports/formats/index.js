// backend/src/exports/formats/index.js
//
// Registre des formats d'export « par projet » de l'Exploration (2026-12-08).
//
// Un format = un fichier de ce dossier qui DÉCRIT le fichier attendu par un
// partenaire (colonnes, ordre, vocabulaire, types de spécimen acceptés). Le
// moteur commun est `exporterFormat` (recherche.controller.js) : il applique
// les filtres de l'écran, le cloisonnement projet et l'écriture en flux de
// l'export standard. Ajouter un format = ajouter un fichier ici et l'inscrire
// dans FORMATS — rien d'autre.
//
// Forme d'un format :
//   code         identifiant d'URL (`?format=vectorgrid`)
//   libelle      nom affiché dans le menu
//   description  une phrase pour le menu
//   provisoire   true tant que le modèle officiel n'est pas intégré
//   types        types de spécimen exportés (les autres sont ignorés)
//   projets      codes projet pour lesquels le format est proposé en premier
//   feuille      nom de l'onglet Excel
//   fichier      préfixe du nom de fichier téléchargé
//   colonnes     [{ header, width, valeur(specimen, { taxon, equipe }) }]
//   garder       (facultatif) specimen → booléen, écarte des lignes
//   trier        (facultatif) comparateur : ordre propre au format (les
//                lignes gardées sont alors retenues puis triées avant écriture)

const vectorgrid = require('./vectorgrid');
const sanger     = require('./sanger');

const FORMATS = new Map([vectorgrid, sanger].map((f) => [f.code, f]));

/** Ce que l'écran a besoin de savoir — jamais les fonctions de colonnes. */
const listerFormats = () => [...FORMATS.values()].map((f) => ({
  code:        f.code,
  libelle:     f.libelle,
  description: f.description,
  provisoire:  Boolean(f.provisoire),
  types:       f.types,
  projets:     f.projets ?? [],
}));

module.exports = { FORMATS, listerFormats };
