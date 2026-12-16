// backend/src/exports/formats/sanger.js
//
// Format d'export Sanger — PROVISOIRE (2026-12-08).
//
// Fiche d'envoi d'échantillons au Wellcome Sanger Institute. Le modèle officiel
// n'a pas encore été transmis : en attendant, ce format suit la logique d'un
// envoi en PLAQUE — une ligne par puits, plaque par plaque — avec le même
// vocabulaire que le modèle d'import IPM (FEMALE, WHOLE_ORGANISM,
// 95%_ETHANOL…), lui-même issu de ces fiches.
//
// Ce qui le distingue de VectorGrid :
//   - seuls les spécimens rangés en PLAQUE sortent (les tubes en boîte ne
//     partent pas au séquençage sous cette forme) ;
//   - les lignes sont triées par plaque puis par puits, colonne par colonne
//     (A1, B1 … H1, A2 …), l'ordre de lecture d'une plaque de 96 puits ;
//   - la plaque et le puits viennent en tête, la collecte ensuite ;
//   - COLLECTED_BY donne l'équipe de la mission (chef puis agents).
//
// Quand le modèle arrivera, seul ce fichier change. À confirmer alors :
// noms exacts des colonnes, puits témoin H12 (ligne vide attendue ou non),
// identifiant taxonomique (TAXON_ID NCBI ?), champs obligatoires.

const v = require('./vocabulaire');

// « C7 » → [6, 2] : colonne d'abord (lecture d'une plaque colonne par colonne).
const cleePuits = (pos) => {
  const m = /^([A-H])(\d{1,2})$/.exec(pos ?? '');
  return m ? [parseInt(m[2], 10), m[1].charCodeAt(0)] : [Infinity, Infinity];
};

const comparer = (a, b) => {
  const pa = a.container?.code ?? '';
  const pb = b.container?.code ?? '';
  if (pa !== pb) return pa.localeCompare(pb, 'fr', { numeric: true });
  const [ca, la] = cleePuits(a.position);
  const [cb, lb] = cleePuits(b.position);
  return ca - cb || la - lb || a.id - b.id;
};

module.exports = {
  code:        'sanger',
  libelle:     'Sanger',
  description: 'Fiche d\'envoi en plaque : une ligne par puits, plaque par plaque.',
  provisoire:  true,
  // Seuls les moustiques se rangent en plaque (puces, tiques, phlébotomes et
  // Culicoides sont limités aux boîtes depuis le 2026-12-04).
  types:       ['moustique'],
  projets:     [],
  feuille:     'Sanger',
  fichier:     'sanger',

  // Spécimens en plaque seulement.
  garder: (s) => s.container?.type === 'PLAQUE',
  // Ordre de la plaque, pas celui de l'écran : le moteur trie avant d'écrire.
  trier:  comparer,

  colonnes: [
    { header: 'RACK_OR_PLATE_ID',      width: 22, valeur: (s) => s.container?.code ?? '' },
    { header: 'TUBE_OR_WELL_ID',       width: 16, valeur: (s) => s.position ?? '' },
    { header: 'SERIES',                width: 22, valeur: (s) => s.idTerrain ?? '' },
    { header: 'SCIENTIFIC_NAME',       width: 28, valeur: (s, { taxon }) => v.nomScientifique(taxon) },
    { header: 'GENUS',                 width: 18, valeur: (s, { taxon }) => taxon.genre ?? '' },
    { header: 'SPECIES',               width: 18, valeur: (s, { taxon }) => v.epithete(taxon) },
    { header: 'SEX',                   width: 12, valeur: (s) => v.traduire(v.SEXE, s.sexe) },
    { header: 'LIFESTAGE',             width: 14, valeur: (s) => v.traduire(v.STADE, s.stade) },
    { header: 'ORGANISM_PART',         width: 16, valeur: (s) => v.traduire(v.ORGANE, s.organePreleve) },
    { header: 'PRESERVATIVE_SOLUTION', width: 24, valeur: (s) => v.traduire(v.SOLUTION, s.solution?.nom) },
    { header: 'DATE_OF_COLLECTION',    width: 20, valeur: (s) => v.dateIso(s.dateCollecte) },
    { header: 'COLLECTION_LOCATION',   width: 34, valeur: v.lieu },
    { header: 'DECIMAL_LATITUDE',      width: 16, valeur: v.latitude },
    { header: 'DECIMAL_LONGITUDE',     width: 16, valeur: v.longitude },
    { header: 'ELEVATION',             width: 12, valeur: v.altitude },
    { header: 'COLLECTION_METHOD',     width: 26, valeur: (s) => v.methodeFichier(s.methode?.typeMethode?.code) },
    {
      header: 'COLLECTED_BY', width: 34,
      // Équipe de la MISSION, pas du spécimen : le modèle n'enregistre pas qui
      // a capturé quel individu (même limite que l'export standard).
      valeur: (s, { equipe }) => [equipe.chef, equipe.agents].filter(Boolean).join(', '),
    },
    { header: 'PROJET',                width: 20, valeur: (s) => v.mission(s).projet?.code ?? '' },
    { header: 'MISSION_ORDER_NUMBER',  width: 24, valeur: (s) => v.mission(s).ordreMission ?? '' },
    { header: 'REMARKS',               width: 30, valeur: (s) => s.notes ?? '' },
  ],
  __test__: { comparer },
};
