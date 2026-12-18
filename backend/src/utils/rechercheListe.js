// backend/src/utils/rechercheListe.js
// Recherche plein texte des LISTES de spécimens (2026-12-18), commune aux
// moustiques, tiques, puces, phlébotomes et Culicoides.
//
// Avant, chaque contrôleur comparait la saisie entière à quatre champs : le nom
// du taxon, celui de son parent direct, l'ID terrain et les notes. Or le nom
// d'une espèce n'est que l'épithète (« gambiae ») et son parent est souvent un
// sous-genre ou un complexe : « Anopheles » ne trouvait donc pas les
// Anopheles (Cellia) gambiae, et « Anopheles gambiae » ne trouvait rien du tout.
//
// Désormais la saisie est découpée en mots, et CHAQUE mot doit se retrouver
// quelque part dans la fiche (ET entre les mots, OU entre les champs) :
//   - ID terrain, notes ;
//   - le taxon ou l'un de ses quatre niveaux parents (espèce → complexe →
//     sous-genre → genre → famille, comme TAXONOMIE_INCLUDE) ;
//   - la localité (nom, code) et l'ordre de mission.
// « An. gambiae Marofandilia » trouve donc les An. gambiae de cette localité.
//
// (L'exploration des données a sa propre recherche libre, dans
// utils/specimenSearch.js — buildSpecimenWhere —, restée à l'ancienne règle.)
//
// Les taxons sont résolus D'ABORD dans le dictionnaire (quelques milliers de
// lignes), puis filtrés par identifiant : exprimer la lignée par jointures
// imbriquées sur la table des spécimens coûtait ~1 s pour 750 moustiques.

const prisma = require('../config/prisma');

const MAX_MOTS = 6;

/** Découpe la saisie en mots utiles ; « An. » → « An ». */
function motsRecherche(search) {
  return String(search ?? '')
    .split(/\s+/)
    .map((m) => m.replace(/^[.,;:()«»"']+|[.,;:()«»"']+$/g, ''))
    .filter(Boolean)
    .slice(0, MAX_MOTS);
}

// Échappe les jokers de LIKE. Prisma ne le fait pas pour `contains` : « % »
// ramenait toutes les fiches, « K_D » trouvait KRD (constaté par les tests).
const echapperLike = (mot) => mot.replace(/[\\%_]/g, (c) => `\\${c}`);

// Identifiants des taxons dont le nom, ou celui d'un ancêtre (4 niveaux au
// plus), contient le mot : on part des taxons dont le NOM correspond, puis on
// descend leur arborescence. Requête récursive directe : le même filtre écrit
// en relations Prisma imbriquées (parent.parent.nom…), ou en 4 auto-jointures,
// prenait 0,4 à 0,6 s sur les 13 000 taxons du dictionnaire ; celle-ci ~70 ms.
// Le motif ILIKE échappe % _ et \ : la saisie est cherchée telle quelle.
// Un mot de 1 ou 2 lettres (« An. », « Cx ») ne cherche qu'en DÉBUT de nom :
// c'est une abréviation de genre, et « contient an » ramenait des milliers de
// taxons sans rapport.
async function taxonsCorrespondants(mot) {
  const echappe = echapperLike(mot);
  const motif = mot.length <= 2 ? `${echappe}%` : `%${echappe}%`;
  const lignes = await prisma.$queryRaw`
    WITH RECURSIVE lignee AS (
      SELECT id, 0 AS profondeur FROM taxonomie_specimens WHERE nom ILIKE ${motif}
      UNION ALL
      SELECT enfant.id, lignee.profondeur + 1
        FROM taxonomie_specimens enfant
        JOIN lignee ON enfant.parent_id = lignee.id
       WHERE lignee.profondeur < 4
    )
    SELECT DISTINCT id FROM lignee`;
  return lignes.map((l) => l.id);
}

/**
 * Clauses `where` Prisma pour une saisie libre (une par mot, à placer dans
 * `where.AND`), ou null si la saisie est vide.
 */
async function rechercheSpecimen(search) {
  const mots = motsRecherche(search);
  if (!mots.length) return null;
  return Promise.all(mots.map(async (mot) => {
    const contient = { contains: echapperLike(mot), mode: 'insensitive' };
    const taxons = await taxonsCorrespondants(mot);
    return {
      OR: [
        { idTerrain: contient },
        { notes: contient },
        ...(taxons.length ? [{ taxonomieId: { in: taxons } }] : []),
        { methode: { localite: { nom: contient } } },
        { methode: { localite: { code: contient } } },
        { methode: { localite: { mission: { ordreMission: contient } } } },
      ],
    };
  }));
}

module.exports = { rechercheSpecimen, motsRecherche, MAX_MOTS };
