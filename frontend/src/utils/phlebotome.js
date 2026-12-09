// Caractères propres aux phlébotomes (table dédiée depuis le 2026-12-04).
// Codes = enum EtatAbdominal du schéma Prisma (backend/prisma/schema.prisma).

export const ETATS_ABDOMINAUX = ['a_jeun', 'gorge', 'semi_gravide', 'gravide'];

/** Libellé traduit d'un état abdominal, ou null. */
export const libelleEtatAbdominal = (t, code) =>
  (ETATS_ABDOMINAUX.includes(code) ? t(`phlebotome.etats.${code}`) : null);

export const optionsEtatAbdominal = (t) =>
  ETATS_ABDOMINAUX.map((code) => ({ value: code, label: libelleEtatAbdominal(t, code) }));

/** Montage sur lame : trois états (oui / non / non renseigné). */
export const optionsMontage = (t) => [
  { value: 'oui', label: t('common.yes') },
  { value: 'non', label: t('common.no') },
];
export const libelleMontage = (t, v) => (v == null ? null : (v ? t('common.yes') : t('common.no')));
/** Valeur de formulaire ('oui' | 'non' | '') depuis la valeur en base. */
export const montageVersForm = (v) => (v == null ? '' : (v ? 'oui' : 'non'));
export const montageDepuisForm = (v) => (v === '' || v == null ? null : v === 'oui');
