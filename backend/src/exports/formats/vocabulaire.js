// backend/src/exports/formats/vocabulaire.js
//
// Vocabulaire partagé par les formats d'export par projet (VectorGrid,
// Sanger…) : valeur interne → valeur du fichier, au format IPM / fiches
// d'échantillons (FEMALE, ADULT, WHOLE_ORGANISM, 95%_ETHANOL…).
//
// Inverses des tables de importMappings.js, en retenant la forme que le modèle
// d'import documente — un fichier exporté avec ces valeurs se réimporte. Une
// valeur inconnue sort telle quelle plutôt que vide : mieux vaut une valeur à
// corriger qu'une information perdue.

const { formatTrancheHoraire } = require('../../utils/trancheHoraire');
const { COLLECTION_METHOD } = require('../../utils/importMappings');

const SEXE     = { F: 'FEMALE', M: 'MALE', inconnu: 'UNKNOWN' };
const STADE    = { A: 'ADULT', L: 'LARVA', N: 'NYMPH', E: 'EGG' };
const ORGANE   = { Entier: 'WHOLE_ORGANISM', 'Tête': 'HEAD', Thorax: 'THORAX', Abdomen: 'ABDOMEN' };
const SOLUTION = {
  'Ethanol 95%':   '95%_ETHANOL',
  'Ethanol 70%':   '70%_ETHANOL',
  RNAlater:        'RNALATER',
  'Azote liquide': 'LN2',
  'Sec (épingle)': 'DRY',
  'Silica gel':    'SILICA',
};
const POSITION_PIEGE = { interieur: 'INDOORS', exterieur: 'OUTDOORS' };

const traduire = (table, v) => (v == null || v === '' ? '' : (table[v] ?? v));

// Code de méthode du référentiel → valeur que l'import relit (COLLECTION_METHOD).
// Le code lui-même quand l'import le connaît (CDC, BG, HLC, PMT…) ; sinon un
// libellé anglais explicite. « AUTRE-METHODE », par exemple, existe en base
// mais l'import ne le relit pas (cf. getTemplateMoustiques) ; « OTHER » si.
const METHODE_LIBELLE = {
  'ZP-DP':         'ZP/DP',
  'PIEGE-RG':      'RODENT_TRAP',
  'PIEGE-CO2':     'CO2_TRAP',
  'PRISE-HOTE':    'ON_HOST',
  'AUTRE-METHODE': 'OTHER',
};
const methodeFichier = (code) => {
  if (!code) return '';
  if (COLLECTION_METHOD[code] === code) return code;
  return METHODE_LIBELLE[code] ?? code;
};

// « h19_20 » → « 20:00 » : le modèle d'import attend l'heure de FIN du créneau.
const heureFin = (code) => {
  if (!code) return '';
  const m = /^h\d{2}_(\d{2})$/.exec(code);
  return m ? `${m[1]}:00` : formatTrancheHoraire(code);
};

const localite = (s) => s.methode?.localite ?? {};
const mission  = (s) => localite(s).mission ?? {};

// Du plus large au plus fin (Région | District | Commune | Fokontany), comme le
// documente le modèle d'import ; le nom de la localité en repli.
const lieu = (s) => {
  const l = localite(s);
  const parts = [l.region, l.district, l.commune, l.fokontany].filter(Boolean);
  return parts.length ? parts.join(' | ') : (l.nom ?? '');
};

// Coordonnées du piège d'abord, de la localité en repli (même règle que
// l'export standard).
const latitude  = (s) => s.methode?.latitude  ?? localite(s).latitude  ?? '';
const longitude = (s) => s.methode?.longitude ?? localite(s).longitude ?? '';
const altitude  = (s) => s.methode?.altitudeM ?? localite(s).altitudeM ?? '';

const dateIso = (d) => (d ? new Date(d).toISOString().split('T')[0] : '');

// decomposeTaxon porte déjà le qualificatif : « gambiae s.l. », « sp. »…
const nomScientifique = ({ genre, espece }) => [genre, espece].filter(Boolean).join(' ');
// Vide quand l'espèce n'est pas déterminée, comme le demande le modèle
// d'import ; s.l. / s.s. sont conservés (l'import les relit).
const epithete = ({ espece }) => (espece && espece !== 'sp.' ? espece : '');

module.exports = {
  SEXE, STADE, ORGANE, SOLUTION, POSITION_PIEGE,
  traduire, methodeFichier, heureFin,
  localite, mission, lieu, latitude, longitude, altitude, dateIso,
  nomScientifique, epithete,
};
