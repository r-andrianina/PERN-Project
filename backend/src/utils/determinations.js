// Première détermination des spécimens créés par import (2026-12-10).
//
// La saisie à l'écran écrit la première ligne de l'historique depuis le
// 2026-12-09 (specimenFactory.create) ; les imports ne le faisaient pas, et la
// grande majorité des spécimens n'avait donc aucun historique. Une ligne par
// spécimen ayant un taxon, d'origine « import », saisie par l'auteur de
// l'import. Auteur de l'identification, méthode et date : inconnus du fichier.

const { libelleTaxonomie, TAXONOMIE_INCLUDE } = require('./taxonomyResolve');

const TAILLE_LOT = 500;

/** Libellés affichés (« Anopheles gambiae s.s. »…) pour une liste de taxons. */
async function libellesTaxons(db, ids) {
  const uniques = [...new Set(ids.filter(Boolean))];
  if (!uniques.length) return new Map();
  const taxons = await db.taxonomieSpecimen.findMany({ where: { id: { in: uniques } }, ...TAXONOMIE_INCLUDE });
  return new Map(taxons.map((t) => [t.id, libelleTaxonomie(t) ?? t.nom]));
}

/**
 * @param db            client Prisma ou transaction
 * @param specimenType  'moustique' | 'tique' | 'puce' | …
 * @param specimens     [{ id, taxonomieId }] — tels que renvoyés par createManyAndReturn
 * @param saisiParId    utilisateur qui importe
 */
async function premieresDeterminations(db, specimenType, specimens, saisiParId) {
  const avecTaxon = specimens.filter((s) => s.taxonomieId);
  if (!avecTaxon.length) return 0;
  const libelles = await libellesTaxons(db, avecTaxon.map((s) => s.taxonomieId));
  const donnees = avecTaxon.map((s) => ({
    specimenType,
    specimenId:   s.id,
    taxonomieId:  s.taxonomieId,
    taxonLibelle: libelles.get(s.taxonomieId) ?? null,
    methode:      'non_precisee',
    origine:      'import',
    saisiParId:   saisiParId ?? null,
  }));
  for (let i = 0; i < donnees.length; i += TAILLE_LOT) {
    await db.determinationSpecimen.createMany({ data: donnees.slice(i, i + TAILLE_LOT) });
  }
  return donnees.length;
}

module.exports = { premieresDeterminations, libellesTaxons };
