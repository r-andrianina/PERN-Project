export const GORGEMENT_LABELS = {
  N: 'Non gorgé', PG: 'Partiellement gorgé', G: 'Gorgé', Gr: 'Gravide', SGr: 'Semi-gravide', NC: 'Non collecté',
};

const options = (codes, labels = GORGEMENT_LABELS) => codes.map((value) => ({ value, label: labels[value] }));

// Moustiques : gravide / semi-gravide décrivent le développement des œufs.
export const GORGEMENT_CODES_MOUSTIQUE = ['N', 'G', 'Gr', 'SGr', 'NC'];
export const GORGEMENT_OPTIONS = options(GORGEMENT_CODES_MOUSTIQUE);

// Tiques (2026-12-02) : à jeun, partiellement gorgée, gorgée. « Non renseigné »
// vient en premier car c'est la valeur par défaut : « à jeun » est une
// observation, elle ne doit pas s'enregistrer sans que personne l'ait faite.
export const GORGEMENT_TIQUE_LABELS = {
  NC: 'Non renseigné', N: 'À jeun (non gorgée)', PG: 'Partiellement gorgée', G: 'Gorgée',
};
export const GORGEMENT_CODES_TIQUE = ['NC', 'N', 'PG', 'G'];
export const GORGEMENT_OPTIONS_TIQUE = options(GORGEMENT_CODES_TIQUE, GORGEMENT_TIQUE_LABELS);

export function formatGorgement(code) {
  return GORGEMENT_LABELS[code] ?? code ?? '—';
}

export function formatGorgementTique(code) {
  return GORGEMENT_TIQUE_LABELS[code] ?? GORGEMENT_LABELS[code] ?? code ?? '—';
}
