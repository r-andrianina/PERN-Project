// Caractères propres aux Culicoides (table dédiée depuis le 2026-12-04).
// Codes = enum StatutAbdominalCulicoide du schéma Prisma — classification de
// Dyce (1969) : nullipare, pare, gorgée, gravide.

export const STATUTS_ABDOMINAUX = ['nullipare', 'pare', 'gorgee', 'gravide'];

/** Libellé traduit d'un statut abdominal, ou null. */
export const libelleStatutAbdominal = (t, code) =>
  (STATUTS_ABDOMINAUX.includes(code) ? t(`culicoide.statuts.${code}`) : null);

export const optionsStatutAbdominal = (t) =>
  STATUTS_ABDOMINAUX.map((code) => ({ value: code, label: libelleStatutAbdominal(t, code) }));
