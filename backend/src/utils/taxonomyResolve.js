// backend/src/utils/taxonomyResolve.js
// Résout un couple (genre, espece) — texte libre Excel — vers un id de TaxonomieSpecimen.

const prisma = require('../config/prisma');
const { separerQualificatif } = require('./importMappings');

/**
 * Résout un nœud "espece" (ou "genre" si espèce manque) à partir du couple texte (genre, espece).
 * @param {object} params
 * @param {'moustique'|'tique'|'puce'} params.type
 * @param {string} params.genre
 * @param {string} [params.espece]
 * @returns {Promise<number|null>}  id du TaxonomieSpecimen, ou null si introuvable
 */
async function resolveSpecimenTaxonomyId({ type, genre, espece }) {
  if (!genre) return null;
  const genreNode = await prisma.taxonomieSpecimen.findFirst({
    where: {
      niveau: 'genre',
      type,
      nom:    { equals: genre.trim(), mode: 'insensitive' },
      actif:  true,
    },
  });
  if (!genreNode) return null;
  // La colonne espèce peut porter un qualificatif (« gambiae s.l. », « sp »).
  const { reste, qualificatif } = separerQualificatif(espece ?? '');
  if (!reste) return genreNode.id;

  const noeud = await resoudreEspeceOuComplexe(prisma, {
    genre: { id: genreNode.id }, espece: reste, qualificatif,
  });
  return noeud ? noeud.id : genreNode.id;
}

// ── Complexes d'espèces (2026-12-04) ─────────────────────────────────────────
//
// Chaînes possibles sous un genre :
//   genre › espece
//   genre › sous_genre › espece
//   genre › [sous_genre ›] complexe › espece
// Toute recherche « cette espèce de ce genre » doit couvrir les quatre, sinon
// une espèce rangée dans un complexe retombe en silence au niveau du genre
// (exactement le défaut corrigé pour les sous-genres le 2026-08-20).

/** Nœuds directement sous le genre, ou sous un de ses sous-genres. */
function sousLeGenre(genre) {
  return [{ parent: genre }, { parent: { niveau: 'sous_genre', parent: genre } }];
}
/** Espèces du genre, y compris celles rangées dans un complexe. */
function especesDuGenre(genre) {
  return [...sousLeGenre(genre), { parent: { niveau: 'complexe', OR: sousLeGenre(genre) } }];
}

/**
 * Résout une épithète vers l'espèce ou, le cas échéant, vers son COMPLEXE.
 *
 * Règle (choix du 2026-12-04, pour ne jamais présenter une détermination
 * morphologique comme une espèce au sens strict) :
 *   - « s.s. » explicite            → l'espèce ;
 *   - « s.l. » ou nom sans mention  → le complexe du même nom s'il existe
 *     (« An. gambiae » sur le terrain veut dire gambiae s.l. : la morphologie
 *     ne sépare pas gambiae, arabiensis et merus), sinon l'espèce ;
 *   - une autre espèce du complexe (« arabiensis ») est prise telle qu'écrite.
 *
 * @param {object} db          client Prisma ou transaction
 * @param {object} p.genre     filtre Prisma désignant le nœud genre
 * @param {object} [p.filtre]  contrainte supplémentaire (type…)
 * @returns {Promise<{id:number, niveau:string}|null>}
 */
async function resoudreEspeceOuComplexe(db, { genre, espece, qualificatif, filtre = {} }) {
  if (!espece) return null;
  const nom = { equals: espece.trim(), mode: 'insensitive' };
  const select = { id: true, niveau: true };
  if (qualificatif !== 'ss') {
    const complexe = await db.taxonomieSpecimen.findFirst({
      where: { niveau: 'complexe', nom, actif: true, AND: [filtre, { OR: sousLeGenre(genre) }] },
      select,
    });
    if (complexe) return complexe;
  }
  return db.taxonomieSpecimen.findFirst({
    where: { niveau: 'espece', nom, actif: true, AND: [filtre, { OR: especesDuGenre(genre) }] },
    select,
  });
}

/**
 * Variante mise en cache de resolveSpecimenTaxonomyId, pour les boucles
 * d'import ligne par ligne (imports mono-méthode moustiques/tiques/puces) —
 * une mission compte typiquement quelques dizaines d'espèces distinctes pour
 * des centaines de lignes ; sans cache, chaque ligne relance 1-2 requêtes
 * `findFirst` redondantes. Le cache est scopé à l'appelant (un `Map` par
 * import, jamais partagé entre requêtes) et mémorise aussi les échecs
 * (id introuvable) pour éviter de re-tenter la même résolution négative.
 * @param {Map<string, number|null>} cache
 * @param {object} params  mêmes paramètres que resolveSpecimenTaxonomyId
 * @returns {Promise<number|null>}
 */
async function resolveSpecimenTaxonomyIdCached(cache, params) {
  const key = `${params.type}|${(params.genre || '').trim().toLowerCase()}|${(params.espece || '').trim().toLowerCase()}`;
  if (cache.has(key)) return cache.get(key);
  const id = await resolveSpecimenTaxonomyId(params);
  cache.set(key, id);
  return id;
}

/**
 * Include Prisma à utiliser partout où une taxonomie doit être AFFICHÉE.
 *
 * 4 niveaux de parent, car la chaîne la plus longue est
 * `sous_espece → espece → complexe → sous_genre → genre` (le complexe date du
 * 2026-12-04) : un niveau de moins, et le genre n'est pas chargé —
 * decomposeTaxon ne peut plus le retrouver.
 */
const TAXONOMIE_INCLUDE = {
  include: { parent: { include: { parent: { include: { parent: { include: { parent: true } } } } } } },
};

/**
 * Décompose une taxonomie chargée en { genre, espece }.
 *
 * SOURCE UNIQUE de la présentation taxonomique côté backend (miroir exact de
 * frontend/src/utils/taxoLabel.js).
 *
 * Le genre est retrouvé en REMONTANT la chaîne des parents, et non en supposant
 * que le parent direct est le genre : 412 des 475 moustiques ont une espèce
 * rattachée à un sous-genre (`Aedes (Acartomyia) mariae`). L'ancienne version
 * retombait sur `taxo.nom` et perdait le genre ("mariae") ; le miroir frontend,
 * lui, prenait le sous-genre pour le genre et affichait un nom faux mais
 * plausible ("Acartomyia mariae").
 *
 * Le sous-genre n'est volontairement PAS restitué (choix utilisateur du
 * 2026-09-01) : on veut "Aedes mariae", pas "Aedes (Acartomyia) mariae".
 *
 * @returns {{ genre: string|null, espece: string|null }}
 */
function decomposeTaxon(taxo) {
  if (!taxo) return { genre: null, espece: null };

  let genre = null;
  for (let n = taxo; n; n = n.parent) {
    if (n.niveau === 'genre') { genre = n.nom; break; }
  }

  // Qualificatifs (2026-12-04), pour qu'aucun écran ni export ne confonde une
  // détermination au complexe avec l'espèce au sens strict :
  //   complexe                              → « gambiae s.l. »
  //   espèce nominale de son complexe       → « gambiae s.s. »
  //   genre (espèce non déterminée)         → « sp. »
  let espece = null;
  if (taxo.niveau === 'espece') {
    const p = taxo.parent;
    const nominale = p?.niveau === 'complexe' && p.nom?.toLowerCase() === taxo.nom?.toLowerCase();
    espece = nominale ? `${taxo.nom} s.s.` : taxo.nom;
  } else if (taxo.niveau === 'complexe') {
    espece = `${taxo.nom} s.l.`;
  } else if (taxo.niveau === 'sous_espece') {
    // Pas de 3e colonne : l'épithète sous-spécifique est accolée à l'espèce.
    espece = [taxo.parent?.nom, taxo.nom].filter(Boolean).join(' ');
  } else if (taxo.niveau === 'genre' || taxo.niveau === 'sous_genre') {
    espece = 'sp.';
  }

  // Identification arrêtée au-dessus du genre (famille, ordre…) : faute de
  // colonne dédiée, on expose le taxon le plus précis disponible plutôt que de
  // laisser la ligne vide. Le rang reste lisible au nom lui-même (Culicidae).
  if (!genre && !espece) genre = taxo.nom;

  return { genre, espece };
}

/**
 * Libellé lisible "Genre espèce" à partir d'une taxonomie chargée.
 * Dérivé de decomposeTaxon pour que libellé et colonnes ne divergent jamais.
 */
function libelleTaxonomie(taxo) {
  if (!taxo) return null;
  const { genre, espece } = decomposeTaxon(taxo);
  return [genre, espece].filter(Boolean).join(' ') || null;
}

module.exports = {
  resolveSpecimenTaxonomyId, resolveSpecimenTaxonomyIdCached,
  resoudreEspeceOuComplexe, sousLeGenre, especesDuGenre,
  libelleTaxonomie, decomposeTaxon, TAXONOMIE_INCLUDE,
};
