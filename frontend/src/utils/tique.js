// Règles de saisie d'une tique, partagées par la création (NouveauTique) et la
// modification (TiqueDetail) — 2026-12-02. Elles divergeaient : la création
// bloquait le sexe d'une nymphe, la modification laissait tout passer.

export const estImmature = (stade) => stade === 'L' || stade === 'N';

/**
 * Le sexe ne se lit qu'à l'adulte (la nymphe n'a pas d'orifice génital) : il
 * est forcé à « inconnu » sur une larve ou une nymphe.
 *
 * Un mâle adulte gorgé n'est PAS interdit : chez les Argasidae et beaucoup
 * d'Ixodidae (Rhipicephalus, Amblyomma, Hyalomma…) le mâle prend un repas,
 * mais sans gonfler comme une femelle. « Gorgé » sur un mâle reste suspect
 * (souvent une erreur de saisie) : on avertit, on ne bloque pas — comme l'import.
 */
export function reglesTique({ stade, sexe, gorge }) {
  const immature = estImmature(stade);
  const sexeEffectif = immature ? 'inconnu' : sexe;
  return {
    sexeBloque: immature,
    sexe: sexeEffectif,
    maleGorge: !immature && sexeEffectif === 'M' && gorge === 'G',
  };
}

// Sites de fixation. Les valeurs restent en français (ce qui est stocké en
// base) ; le libellé affiché passe par l'i18n. Fanon, mamelle/scrotum, région
// périanale et queue sont les sites où les tiques se concentrent sur le bétail.
export const PARTIES_CORPS = [
  { value: 'Tête',              cle: 'partieTete' },
  { value: 'Oreille',           cle: 'partieOreille' },
  { value: 'Cou',               cle: 'partieCou' },
  { value: 'Fanon',             cle: 'partieFanon' },
  { value: 'Dos',               cle: 'partieDos' },
  { value: 'Flanc',             cle: 'partieFlanc' },
  { value: 'Ventre',            cle: 'partieVentre' },
  { value: 'Aisselle',          cle: 'partieAisselle' },
  { value: 'Aine',              cle: 'partieAine' },
  { value: 'Mamelle / scrotum', cle: 'partieMamelle' },
  { value: 'Région périanale',  cle: 'partiePerianale' },
  { value: 'Queue',             cle: 'partieQueue' },
  { value: 'Patte',             cle: 'partiePatte' },
  { value: 'Autre',             cle: 'partieAutre' },
];

/** Options du sélecteur ; une valeur ancienne saisie en texte libre reste affichée. */
/** Libellé dans la langue de l'écran ; une valeur libre ancienne est rendue telle quelle. */
export function libellePartieCorps(t, valeur) {
  const p = PARTIES_CORPS.find((x) => x.value === valeur);
  return p ? t(`nouveauTique.${p.cle}`) : valeur;
}

export function optionsPartiesCorps(t, valeurActuelle) {
  const opts = PARTIES_CORPS.map((p) => ({ value: p.value, label: t(`nouveauTique.${p.cle}`) }));
  if (valeurActuelle && !PARTIES_CORPS.some((p) => p.value === valeurActuelle)) {
    opts.push({ value: valeurActuelle, label: valeurActuelle });
  }
  return opts;
}

// Méthodes de collecte vues sous l'angle de l'hôte. Pas de colonne en base
// pour ça : on se fie aux codes du référentiel (seed.js).
const METHODES_SUR_HOTE  = ['PRISE-HOTE', 'PIEGE-RG'];
const METHODES_SANS_HOTE = ['DRAGGING', 'PIEGE-CO2'];

/** 'sur' (collecte sur l'animal), 'sans' (tiques en quête), 'neutre' sinon. */
export function modeHote(methode) {
  const code = methode?.typeMethode?.code?.toUpperCase();
  if (!code) return 'neutre';
  if (METHODES_SUR_HOTE.includes(code)) return 'sur';
  if (METHODES_SANS_HOTE.includes(code)) return 'sans';
  return 'neutre';
}

/** Libellé d'un hôte dans un sélecteur. */
export const libelleHote = (h, repli) =>
  `${h.idTerrain || `#${h.id}`} — ${h.taxonomieHote?.nom || repli}${h.especeLocale ? ` (${h.especeLocale})` : ''}`;
