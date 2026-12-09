// backend/src/exports/formats/vectorgrid.js
//
// Format d'export VectorGrid — PROVISOIRE (2026-12-08).
//
// Le modèle officiel du projet n'a pas encore été transmis. En attendant, ce
// format reprend les colonnes du modèle d'import moustiques (format IPM,
// `TEMPLATE_COLUMNS` de import.controller.js), dont le vocabulaire vient des
// fiches d'échantillons VectorGrid / Sanger (SERIES, ORGANISM_PART,
// PRESERVATIVE_SOLUTION, BOX_PLATE_ID, TUBE_OR_WELL_ID…). Avantage : le fichier
// produit se RÉIMPORTE tel quel dans SpécimenManager.
//
// Quand le modèle arrivera, seul ce fichier change : noms et ordre des
// colonnes, vocabulaires, colonnes ajoutées ou retirées. Le moteur
// (`exporterFormat` dans recherche.controller.js) n'a pas à bouger.

const v = require('./vocabulaire');

module.exports = {
  code:        'vectorgrid',
  libelle:     'VectorGrid',
  description: 'Fiche d\'échantillons VectorGrid (colonnes du format IPM, réimportable).',
  // Tant que le modèle officiel n'est pas intégré : l'écran le signale.
  provisoire:  true,
  // VectorGrid porte sur les moustiques. Les autres types cochés sont ignorés.
  types:       ['moustique'],
  // Projets pour lesquels ce format est proposé en premier (par CODE projet,
  // insensible à la casse) — sans migration ni réglage en base.
  projets:     ['VECTORGRID'],
  feuille:     'VectorGrid',
  fichier:     'vectorgrid',

  colonnes: [
    { header: 'SERIES',                width: 22, valeur: (s) => s.idTerrain ?? '' },
    { header: 'MISSION_ORDER_NUMBER',  width: 24, valeur: (s) => v.mission(s).ordreMission ?? '' },
    { header: 'PROJET',                width: 20, valeur: (s) => v.mission(s).projet?.code ?? '' },
    { header: 'COLLECTION_LOCATION',   width: 34, valeur: v.lieu },
    { header: 'WHAT_3_WORDS',          width: 20, valeur: (s) => v.localite(s).code ?? '' },
    { header: 'DECIMAL_LATITUDE',      width: 16, valeur: v.latitude },
    { header: 'DECIMAL_LONGITUDE',     width: 16, valeur: v.longitude },
    { header: 'ELEVATION',             width: 12, valeur: v.altitude },
    { header: 'DATE_OF_COLLECTION',    width: 20, valeur: (s) => v.dateIso(s.dateCollecte) },
    { header: 'COLLECTION_METHOD',     width: 26, valeur: (s) => v.methodeFichier(s.methode?.typeMethode?.code) },
    { header: 'OUTDOORS_INDOORS',      width: 18, valeur: (s) => v.traduire(v.POSITION_PIEGE, s.methode?.interieurExterieur) },
    { header: 'TIME_OF_COLLECTION',    width: 20, valeur: (s) => v.heureFin(s.trancheHoraire) },
    { header: 'SCIENTIFIC_NAME',       width: 28, valeur: (s, { taxon }) => v.nomScientifique(taxon) },
    { header: 'GENUS',                 width: 18, valeur: (s, { taxon }) => taxon.genre ?? '' },
    { header: 'SPECIES',               width: 18, valeur: (s, { taxon }) => v.epithete(taxon) },
    { header: 'NUMBER',                width: 10, valeur: (s) => s.nombre ?? 1 },
    { header: 'SEX',                   width: 12, valeur: (s) => v.traduire(v.SEXE, s.sexe) },
    { header: 'LIFESTAGE',             width: 14, valeur: (s) => v.traduire(v.STADE, s.stade) },
    { header: 'BLOOD_MEAL',            width: 14, valeur: (s) => s.repasSang ?? '' },
    { header: 'PARITY',                width: 14, valeur: (s) => s.parite ?? '' },
    { header: 'ORGANISM_PART',         width: 16, valeur: (s) => v.traduire(v.ORGANE, s.organePreleve) },
    { header: 'PRESERVATIVE_SOLUTION', width: 24, valeur: (s) => v.traduire(v.SOLUTION, s.solution?.nom) },
    { header: 'BOX_PLATE_ID',          width: 18, valeur: (s) => s.container?.code ?? '' },
    { header: 'TUBE_OR_WELL_ID',       width: 16, valeur: (s) => s.position ?? '' },
    { header: 'REMARKS',               width: 30, valeur: (s) => s.notes ?? '' },
  ],
};
