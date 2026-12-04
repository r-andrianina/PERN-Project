import { tCourant } from '../lib/i18n';

// Libellés traduits (2026-12-03), lus dans la langue courante — cf. gorgement.js.
const CODES = ['E', 'L', 'N', 'A'];
const libelle = (code) => tCourant(`libelles.stade.${code}`);

export const STADE_LABELS = Object.defineProperties({}, Object.fromEntries(
  CODES.map((c) => [c, { get: () => libelle(c), enumerable: true }]),
));

const option = (value) => ({ value, get label() { return libelle(value); } });

export const STADE_OPTIONS_MOUSTIQUE = ['A', 'N', 'L', 'E'].map(option);

export const STADE_OPTIONS_TIQUE = ['A', 'N', 'L'].map(option);

export const STADE_OPTIONS_PUCE = STADE_OPTIONS_MOUSTIQUE;
// Phlébotomes : holométaboles comme les moustiques (œuf, larve, nymphe, adulte).
export const STADE_OPTIONS_PHLEBOTOME = STADE_OPTIONS_MOUSTIQUE;
export const STADE_OPTIONS_CULICOIDE  = STADE_OPTIONS_MOUSTIQUE;

export function formatStade(code) {
  return (CODES.includes(code) ? STADE_LABELS[code] : undefined) ?? code ?? '—';
}
