import { tCourant } from '../lib/i18n';

// Libellés traduits (2026-12-03) : lus dans la langue courante à chaque
// affichage. Les options restent des tableaux constants, mais leur `label`
// est un accesseur — un composant qui utilise useT() se re-rend au changement
// de langue et relit donc le bon texte.
const libelle = (groupe, code) => {
  const cle = `libelles.${groupe}.${code}`;
  const v = tCourant(cle);
  return v === cle ? undefined : v;
};
const table = (groupe, codes) => Object.defineProperties({}, Object.fromEntries(
  codes.map((c) => [c, { get: () => libelle(groupe, c), enumerable: true }]),
));
const options = (codes, groupe) => codes.map((value) => ({ value, get label() { return libelle(groupe, value); } }));

export const GORGEMENT_LABELS = table('gorgement', ['N', 'PG', 'G', 'Gr', 'SGr', 'NC']);

// Moustiques : gravide / semi-gravide décrivent le développement des œufs.
export const GORGEMENT_CODES_MOUSTIQUE = ['N', 'G', 'Gr', 'SGr', 'NC'];
export const GORGEMENT_OPTIONS = options(GORGEMENT_CODES_MOUSTIQUE, 'gorgement');

// Tiques (2026-12-02) : à jeun, partiellement gorgée, gorgée. « Non renseigné »
// vient en premier car c'est la valeur par défaut : « à jeun » est une
// observation, elle ne doit pas s'enregistrer sans que personne l'ait faite.
export const GORGEMENT_CODES_TIQUE = ['NC', 'N', 'PG', 'G'];
export const GORGEMENT_TIQUE_LABELS = table('gorgementTique', GORGEMENT_CODES_TIQUE);
export const GORGEMENT_OPTIONS_TIQUE = options(GORGEMENT_CODES_TIQUE, 'gorgementTique');

export function formatGorgement(code) {
  return GORGEMENT_LABELS[code] ?? code ?? '—';
}

export function formatGorgementTique(code) {
  return GORGEMENT_TIQUE_LABELS[code] ?? GORGEMENT_LABELS[code] ?? code ?? '—';
}
