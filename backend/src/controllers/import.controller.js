// backend/src/controllers/import.controller.js
// Import de spécimens moustiques depuis un fichier Excel au format IPM.
//
// Stratégie :
//   - PROJET               → projet trouvé par code/nom ou créé automatiquement
//   - MISSION_ORDER_NUMBER → mission trouvée ou créée automatiquement (rattachée au projet)
//   - WHAT_3_WORDS         → localité cherchée par code, puis par GPS (seuil 2 km), puis créée
//   - COLLECTION_METHOD    → méthode cherchée par typeMethode.code
//   - BOX_PLATE_ID         → container créé automatiquement si absent
//   - SCIENTIFIC_NAME      → taxonomie résolue par genus+species
//   - Lignes inconnues     → reportées dans logs[], non bloquantes

const crypto   = require('crypto');
const ExcelJS  = require('exceljs');
const prisma   = require('../config/prisma');
const {
  LIFESTAGE, SEX, COLLECTION_METHOD, PRESERVATIVE, ORGANISM_PART, BLOOD_MEAL, PARITE,
  INTERIEUR_EXTERIEUR,
  normalizeKey, buildHeaderMap, cellValue, hasHeader,
  resolveTaxonInput, buildHeaderReport, parseCatchId, clePiege,
  // Noms de colonnes : jamais de littéral en dur ici, sinon le contrôleur et la
  // table d'alias divergent à nouveau (cf. commentaire de FIELD_COLUMNS).
  FIELD_COLUMNS: COL,
} = require('../utils/importMappings');
const { getAccessibleProjetIds, assertProjetAccessible } = require('../utils/access');
const { buildAuditData, notifierActivite, ACTIONS } = require('../utils/audit');
const { resoudreEspeceOuComplexe } = require('../utils/taxonomyResolve');
const { parseTrancheHoraire } = require('../utils/trancheHoraire');
const { nouveauRegistre, enregistrerTube, tubesHorsProtocole } = require('../utils/protocoleTube');
const { lireReperesPieges } = require('../utils/feuilleGps');
const {
  chargerClasseurUtilisateur, premiereFeuille, assertVolumeTraitable,
} = require('../utils/excelGuards');
const {
  nouveauCollecteur, reduireAuxLignesACorriger, nomFichierACorriger,
} = require('../utils/importLignesACorriger');
const AppError = require('../utils/AppError');
const { datePoseDe } = require('../utils/nuitPiege');
const { premieresDeterminations } = require('../utils/determinations');
const { peut } = require('../config/rbac');

// ── Bornes d'exécution ───────────────────────────────────────────
// Toutes exposées ici plutôt que dispersées : ce sont les garde-fous qui font
// la différence entre un import de 500 lignes (le cas réel) et un fichier qui
// met le backend à genoux.

// Lignes insérées par appel `createMany`. 500 tient largement sous la limite de
// paramètres liés de PostgreSQL (~65 535 pour ~15 colonnes) tout en réduisant
// d'un facteur 500 le nombre d'aller-retours : l'ancien code faisait UN
// `create()` par ligne, soit 1000 allers-retours pour un fichier de 1000 lignes.
const TAILLE_LOT_INSERT = 500;

// Découpage des listes passées à un `in:` Prisma. Sans découpage, un fichier de
// plus de ~65 000 lignes faisait échouer le préchargement des idTerrain sur la
// limite de paramètres de PostgreSQL — donc l'import entier, sans message clair.
const TAILLE_LOT_IN = 2000;

// Plafond de messages détaillés renvoyés dans la réponse JSON. Un fichier de
// 20 000 lignes toutes fautives produisait 20 000 objets sérialisés dans une
// seule réponse (plusieurs dizaines de Mo) puis autant de lignes de tableau à
// rendre côté navigateur. Les COMPTEURS, eux, restent exacts : seul le détail
// est tronqué, et la troncature est annoncée à l'utilisateur.
const MAX_LOGS = 2000;

// Délais de la transaction d'import. Un import de 20 000 lignes par lots de 500
// tient très en deçà, mais une base distante et chargée mérite de la marge.
// Réglables sans redéploiement de code (variables d'environnement).
const TX_TIMEOUT_MS = Number(process.env.IMPORT_TX_TIMEOUT_MS) || 10 * 60 * 1000;
const TX_MAXWAIT_MS  = Number(process.env.IMPORT_TX_MAXWAIT_MS) || 30 * 1000;

// Taille maximale du fichier « lignes à corriger » joint au résultat d'import
// (avant encodage base64, qui ajoute un tiers).
const MAX_OCTETS_FICHIER_A_CORRIGER = 8 * 1024 * 1024;

// Longueurs maximales imposées par le schéma Prisma. Elles étaient jusqu'ici
// découvertes à l'insertion (erreur P2000 remontée en « ERREUR_BDD » opaque) ;
// avec l'insertion par lots, un seul débordement ferait échouer tout un lot.
// On tronque donc en amont, en le signalant.
const LONGUEURS_MAX = {
  idTerrain:     50,
  position:      10,
  stade:         50,
  parite:        50,
  organePreleve: 100,
};

// En-têtes obligatoires. La taxonomie accepte deux formats au choix : le nom
// scientifique complet (SCIENTIFIC_NAME) ou les colonnes structurées
// (GENUS [+ SPECIES]) — exiger strictement le premier rejetait des fichiers
// dont l'information taxonomique était pourtant bien présente.
// Renvoie un message d'erreur, ou null si tout est présent.
function checkRequiredHeaders(hMap) {
  for (const h of [COL.idTerrain[0], COL.ordreMission[0]]) {
    if (!hasHeader(hMap, h)) {
      return `Colonne obligatoire manquante : "${h}". Vérifiez que le fichier suit le format IPM.`;
    }
  }
  if (!hasHeader(hMap, COL.nomScientifique[0]) && !hasHeader(hMap, COL.genre[0])) {
    return 'Colonne taxonomique manquante : il faut soit "SCIENTIFIC_NAME" (Genre espèce), soit "GENUS" (+ "SPECIES" optionnelle).';
  }
  return null;
}

/**
 * Empreinte SHA-256 du fichier déposé.
 *
 * Protège contre le RÉ-IMPORT d'un fichier déjà passé. C'est volontairement
 * découplé de l'unicité de `idTerrain` : une ligne peut légitimement partager
 * son SERIES avec d'autres (un tube reçoit plusieurs lots), alors qu'un fichier
 * entier n'a aucune raison d'être importé deux fois.
 *
 * Un fichier corrigé puis redéposé a une empreinte différente : il passe.
 */
function empreinteFichier(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Cherche un import antérieur du même fichier.
 * S'appuie sur les entrées d'audit `ImportMoustiques`, qui portent déjà le nom
 * du fichier et les compteurs — pas de table ni de migration supplémentaire.
 * @returns {Promise<object|null>} l'entrée d'audit la plus ancienne, ou null
 */
async function importAnterieur(empreinte) {
  const entrees = await prisma.auditLog.findMany({
    where:   { entity: 'ImportMoustiques', newValues: { path: ['empreinte'], equals: empreinte } },
    orderBy: { createdAt: 'asc' },
    // Plusieurs entrées par import (une par mission touchée) : on en prend
    // assez pour trouver la première qui a réellement écrit quelque chose.
    take:    20,
    select:  { createdAt: true, newValues: true, user: { select: { nom: true, prenom: true } } },
  });
  // Une tentative qui n'a créé AUCUN spécimen (fichier entièrement rejeté) ne
  // doit pas bloquer une nouvelle tentative : il n'y a pas de doublon possible.
  // Le filtre se fait ici plutôt que dans le `where` pour ne pas dépendre du
  // support des comparaisons numériques sur chemin JSON côté Prisma/PostgreSQL.
  return entrees.find((e) => Number(e.newValues?.importes ?? 0) > 0) ?? null;
}

/** Résumé d'un import antérieur, tel que l'interface l'affiche. */
function decrireImportAnterieur(precedent) {
  const q = precedent.newValues ?? {};
  return {
    date:         precedent.createdAt,
    par:          precedent.user ? `${precedent.user.prenom} ${precedent.user.nom}` : 'un utilisateur',
    fichier:      q.fichier ?? null,
    importes:     q.importes ?? null,
    ordreMission: q.ordreMission ?? null,
  };
}

/** Forcer le ré-import d'un fichier : gestionnaire de données et administrateur. */
function peutForcerReimport(user) {
  return peut(user?.role, 'donnees.importer');
}

/**
 * Compacte une liste de numéros de ligne en plages lisibles.
 * [238,239,240,245,247] → "238-240, 245, 247"
 * Tronqué au-delà de 8 groupes : un rapport doit rester lisible.
 */
function compacterLignes(lignes) {
  const tri = [...new Set(lignes.filter((n) => Number.isFinite(n)))].sort((a, b) => a - b);
  const groupes = [];
  for (const n of tri) {
    const dernier = groupes[groupes.length - 1];
    if (dernier && n === dernier[1] + 1) dernier[1] = n;
    else groupes.push([n, n]);
  }
  const texte = groupes.slice(0, 8).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
  return groupes.length > 8 ? `${texte}, +${groupes.length - 8} autres` : texte;
}

// ── Témoin négatif de plaque (SOP) ───────────────────────────
// Le dernier puits d'une plaque 96 est réservé au témoin négatif : il ne
// reçoit JAMAIS de spécimen. La valeur était écrite en dur à trois endroits ;
// elle est ici, une fois.
const POSITION_TEMOIN = 'H12';

// Un container est une plaque si son code porte le préfixe `P_`. C'est la
// règle déjà appliquée par l'aperçu et par `resolveContainer` ; la reprendre
// ici évite qu'import et aperçu ne rendent des verdicts différents sur la
// même ligne — le défaut qu'on paie a chaque fois qu'une regle est recopiee.
const estCodePlaque = (boxId) => Boolean(boxId) && /^P_/i.test(boxId);

/**
 * La ligne décrit-elle le puits témoin d'une plaque ?
 *
 * Le fichier de terrain porte une ligne pour H12 afin que la plaque soit
 * décrite en entier, mais ce puits ne contient pas d'insecte : ni
 * SCIENTIFIC_NAME ni GENUS n'y sont renseignés, et c'est NORMAL. L'import le
 * rejetait en « Taxonomie manquante », si bien qu'un fichier parfaitement
 * conforme au protocole sortait avec une erreur par plaque.
 *
 * L'absence de taxonomie fait partie de la définition, volontairement : une
 * ligne H12 QUI PORTE une taxonomie décrit un vrai spécimen mal placé, pas un
 * témoin. Celle-là continue d'être signalée et importée sans position.
 */
const estPuitsTemoin = (boxId, position, genre) =>
  !genre
  && estCodePlaque(boxId)
  && String(position ?? '').trim().toUpperCase() === POSITION_TEMOIN;

// Positions libres d'une plaque (le témoin exclu) à partir d'une liste d'occupées
function freePlaquePositions(occupiedSet) {
  const out = [];
  for (const r of 'ABCDEFGH') {
    for (let c = 1; c <= 12; c++) {
      const p = `${r}${c}`;
      if (p !== POSITION_TEMOIN && !occupiedSet.has(p)) out.push(p);
    }
  }
  return out;
}

// ── Helpers internes ─────────────────────────────────────────

// Bornes du « numéro de série » de date Excel : 1 = 1900-01-01,
// 2958465 = 9999-12-31. Hors de cette plage, un nombre n'est pas une date.
const EXCEL_SERIAL_MIN = 1;
const EXCEL_SERIAL_MAX = 2958465;

/**
 * Convertit une valeur de cellule en Date.
 *
 * ExcelJS ne renvoie un objet Date que si la cellule porte un FORMAT de date.
 * Une colonne saisie en « Standard » (le cas le plus courant quand le fichier
 * transite par un export CSV puis un ré-enregistrement) renvoie le numéro de
 * série Excel brut — ex : 45366. `new Date(45366)` l'interprétait alors comme
 * 45 366 millisecondes depuis l'epoch, soit **1970-01-01**, enregistré en base
 * en silence. C'était une corruption de données invisible : la ligne passait,
 * la date était fausse.
 *
 * Le décalage de référence est 1899-12-30 (et non le 31) : Excel considère à
 * tort 1900 comme bissextile, convention reproduite ici pour rester aligné sur
 * ce qu'affiche Excel.
 */
const toDate = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;

  if (typeof v === 'number' && Number.isFinite(v)) {
    if (v < EXCEL_SERIAL_MIN || v > EXCEL_SERIAL_MAX) return null;
    // Partie entière = jours ; on ignore la fraction horaire (l'heure de
    // collecte a sa propre colonne, TIME_OF_COLLECTION).
    const ms = Math.floor(v) * 86400000;
    const d  = new Date(Date.UTC(1899, 11, 30) + ms);
    return isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
};

const toString = (v) => (v === null || v === undefined ? null : String(v).trim() || null);

/**
 * Tronque une valeur à la longueur admise par la colonne, en signalant.
 * Le schéma impose des VarChar : sans ce contrôle, un débordement produisait un
 * P2000 à l'insertion — ligne perdue avec un message opaque, et depuis le
 * passage à l'insertion par lots, c'est tout le lot qui aurait échoué.
 */
function tronquer(valeur, champ, signaler) {
  const max = LONGUEURS_MAX[champ];
  if (valeur == null || max == null || String(valeur).length <= max) return valeur;
  const coupe = String(valeur).slice(0, max);
  signaler?.('avertissement', 'VALEUR_TRONQUEE',
    `Champ "${champ}" trop long (${String(valeur).length} caractères, maximum ${max}) — tronqué à "${coupe}"`);
  return coupe;
}

/** Découpe un tableau en tranches de `taille` — pour les `in:` Prisma. */
function parLots(tableau, taille) {
  const lots = [];
  for (let i = 0; i < tableau.length; i += taille) lots.push(tableau.slice(i, i + taille));
  return lots;
}

/**
 * Message d'erreur base de données présentable à l'utilisateur.
 *
 * `err.message` de Prisma expose les noms de contraintes, de colonnes et parfois
 * les valeurs en cause : le renvoyer au client était une fuite d'information sur
 * la structure interne. On mappe les codes connus et on journalise le détail
 * complet côté serveur, où il reste exploitable.
 */
function messageErreurBdd(err, contexte) {
  console.error(`[import] Erreur base de données (${contexte}) :`, err?.code ?? '', err?.message ?? err);
  switch (err?.code) {
    case 'P2002': return 'Doublon de contrainte unique (identifiant terrain déjà utilisé)';
    case 'P2003': return 'Référence invalide — une donnée liée (mission, taxonomie, container) est introuvable';
    case 'P2000': return 'Valeur trop longue pour la colonne visée';
    case 'P2025': return 'Enregistrement lié introuvable';
    case 'P2024': return 'Base de données saturée (délai d\'attente de connexion dépassé)';
    case 'P1001':
    case 'P1002': return 'Base de données injoignable';
    default:      return 'erreur base de données inattendue';
  }
}

/**
 * Collecteur de messages borné.
 *
 * Les compteurs restent EXACTS quel que soit le volume ; seul le détail cesse
 * d'être conservé au-delà de MAX_LOGS. Sans cette borne, un fichier entièrement
 * fautif produisait une réponse JSON de plusieurs dizaines de Mo, coûteuse à
 * sérialiser côté serveur et impossible à afficher côté navigateur.
 */
function nouveauJournal(max = MAX_LOGS) {
  const entrees = [];
  // Décompte des codes d'erreur, tenu à la volée : il doit rester juste même
  // quand le détail est tronqué (l'ancien code le recalculait en parcourant
  // `logs`, ce qui aurait sous-compté dès la première troncature).
  const resume    = {};
  const compteurs = { erreur: 0, avertissement: 0, info: 0 };
  let omis = 0;

  return {
    entrees, resume, compteurs,
    push(entree) {
      if (entree.niveau in compteurs) compteurs[entree.niveau]++;
      if (entree.niveau === 'erreur') resume[entree.code] = (resume[entree.code] ?? 0) + 1;
      if (entrees.length < max) entrees.push(entree);
      else omis++;
    },
    get omis() { return omis; },
    /** Ajoute, si nécessaire, la ligne annonçant la troncature. */
    finaliser() {
      if (omis > 0) {
        entrees.push({
          ligne: 0, idTerrain: null, niveau: 'avertissement', code: 'RAPPORT_TRONQUE',
          raison: `Rapport tronqué : ${omis} message(s) supplémentaire(s) non affiché(s). `
                + 'Les compteurs ci-dessus restent exacts — corrigez les erreurs listées puis relancez.',
        });
      }
      return entrees;
    },
  };
}

const toFloat = (v) => {
  if (v === null || v === undefined) return null;
  const n = parseFloat(v);
  return isNaN(n) ? null : n;
};

/** Distance Haversine en kilomètres entre deux points GPS. */
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Seuil GPS pour rattacher un spécimen à une localité existante (2 km)
const GPS_THRESHOLD_KM = 2;

/**
 * Extrait le nom de localité depuis la colonne COLLECTION_LOCATION.
 * "Mahajanga | Boeny | Marovoay | Tsararano" → "Tsararano"
 */
function parseLocationNom(raw) {
  if (!raw) return null;
  const parts = String(raw).split('|').map(p => p.trim()).filter(Boolean);
  return parts[parts.length - 1]?.slice(0, 200) ?? null;
}

// cache : un projet compte typiquement 2-5 solutions de conservation
// distinctes pour des centaines de lignes — sans cache, chaque ligne
// relance la même requête `findFirst`.
/**
 * Résout un couple (genre, espèce) vers une entrée du dictionnaire taxonomique.
 *
 * Repli au niveau du GENRE si l'espèce n'est pas trouvée — l'appelant lit
 * `niveau` pour décider s'il doit avertir.
 *
 * Factorisé ici parce que l'import et la validation à sec doivent rendre
 * exactement le même verdict : les deux copies avaient déjà divergé une fois
 * (correctif sous-genre du 2026-08-20 appliqué d'un seul côté), ce qui faisait
 * annoncer « valide » à l'aperçu puis rejeter la ligne à l'import.
 *
 * @returns {Promise<{id: number, niveau: string}|null>}
 */
// Cet import écrit dans la table `moustiques`, et seulement là (cf. l'en-tête
// du fichier). La résolution DOIT donc être bornée à la taxonomie de type
// `moustique`.
//
// Sans cette borne, depuis que le dictionnaire contient les 5 799 espèces de
// type `autre` (import du 2026-09-23), une ligne « Culicoides abchazicus »
// dans un fichier de terrain trouvait sa taxonomie et devenait un MOUSTIQUE,
// en silence — alors que la saisie manuelle la refuse (specimenFactory.js :
// « Taxonomie de type non-moustique »). Avant cet import du dictionnaire, la
// même ligne échouait bruyamment en « Taxonomie introuvable » : l'ajout des
// espèces avait donc transformé une erreur visible en erreur muette, qui
// aurait faussé les densités captures/piège/nuit.
const TYPE_IMPORT = 'moustique';

// Un nœud SANS type est accepté, seul un type différent est refusé — même
// convention que la saisie manuelle (`specimenFactory.js` : `if (taxoType &&
// taxo.type && taxo.type !== taxoType)`). La colonne est nullable, et rien ne
// garantit que les nœuds créés à la main portent un type.
const TYPE_COMPATIBLE = [{ type: TYPE_IMPORT }, { type: null }];

async function resoudreTaxonomie(db, genus, species, qualificatif = null) {
  if (!genus) return null;

  if (species) {
    // Espèce ou complexe, selon le qualificatif (s.l./s.s.) — cf.
    // resoudreEspeceOuComplexe. Couvre aussi les espèces rangées sous un
    // sous-genre (Anopheles (Cellia) coustani) ou dans un complexe.
    const noeud = await resoudreEspeceOuComplexe(db, {
      genre:  { niveau: 'genre', nom: { equals: genus, mode: 'insensitive' } },
      espece: species,
      qualificatif,
      filtre: { OR: TYPE_COMPATIBLE },
    });
    if (noeud) return noeud;
  }

  return db.taxonomieSpecimen.findFirst({
    where: {
      niveau: 'genre',
      nom:    { equals: genus, mode: 'insensitive' },
      actif:  true,
      OR:     TYPE_COMPATIBLE,
    },
    select: { id: true, niveau: true },
  });
}

/**
 * Messages du rapport selon le nœud retenu — partagés par l'import et
 * l'aperçu, qui doivent annoncer la même chose.
 *
 *  - genre, espèce saisie        → avertissement : l'espèce est introuvable ;
 *  - genre, rien ou « sp. »      → info : non déterminée sur le terrain, normal ;
 *  - complexe, nom sans mention  → info : on dit pourquoi « gambiae » est
 *    devenu « gambiae s.l. », et comment demander l'espèce stricte ;
 *  - espèce alors que « s.l. »   → avertissement : aucun complexe de ce nom
 *    dans le dictionnaire, la fiche porte l'espèce faute de mieux.
 * @returns {{niveau: string, code: string, raison: string}[]}
 */
function messagesResolutionTaxo(taxo, { taxoLabel, species, qualificatif }) {
  if (!taxo) return [];
  if (taxo.niveau === 'genre') {
    return species
      ? [{ niveau: 'avertissement', code: 'TAXO_NIVEAU_GENRE',
        raison: `"${taxoLabel}" résolu au genre uniquement — espèce "${species}" introuvable dans le dictionnaire` }]
      : [{ niveau: 'info', code: 'TAXO_ESPECE_NON_DETERMINEE',
        raison: `"${taxoLabel}" — espèce non déterminée sur le terrain, rattaché au genre (sp.)` }];
  }
  if (taxo.niveau === 'complexe' && qualificatif !== 'sl') {
    return [{ niveau: 'info', code: 'TAXO_RATTACHE_COMPLEXE',
      raison: `"${taxoLabel}" rattaché au complexe ${species} s.l. — la morphologie ne distingue pas les espèces du complexe. `
        + `Écrire « ${species} s.s. » pour l'espèce au sens strict (identification moléculaire)` }];
  }
  if (taxo.niveau === 'espece' && qualificatif === 'sl') {
    return [{ niveau: 'avertissement', code: 'TAXO_COMPLEXE_INCONNU',
      raison: `"${taxoLabel}" : aucun complexe « ${species} » dans le dictionnaire — rattaché à l'espèce ${species}. `
        + 'Créez le complexe dans le dictionnaire pour distinguer s.l. et s.s.' }];
  }
  return [];
}

/**
 * Le genre existe-t-il dans le dictionnaire, mais sous un AUTRE type ?
 * Sert uniquement à rédiger l'erreur : dire « introuvable » d'un Culicoides
 * serait faux et enverrait l'utilisateur chercher une entrée à créer, alors
 * qu'elle existe et que le vrai problème est le choix de l'import.
 * Une requête, seulement sur le chemin d'échec.
 * @returns {Promise<string|null>} le type trouvé ('autre', 'tique'…) ou null
 */
async function typeHorsImport(db, genus) {
  if (!genus) return null;
  const n = await db.taxonomieSpecimen.findFirst({
    where: {
      niveau: 'genre',
      nom:    { equals: genus, mode: 'insensitive' },
      actif:  true,
      type:   { not: TYPE_IMPORT },
    },
    select: { type: true },
  });
  return n?.type ?? null;
}

/** Message d'échec de résolution, précis sur la cause. */
async function messageTaxonomieIntrouvable(db, taxoLabel, genus, species) {
  const autreType = await typeHorsImport(db, genus);
  if (autreType) {
    return `"${taxoLabel}" est une taxonomie de type « ${autreType} », or cet import ne crée que des moustiques `
      + `— saisir ce spécimen depuis l'écran « Autres spécimens » (genre: ${genus}, espèce: ${species ?? '—'})`;
  }
  return `Taxonomie "${taxoLabel}" introuvable dans le dictionnaire (genre: ${genus ?? '—'}, espèce: ${species ?? '—'})`;
}

async function resolveSolution(db, rawValue, cache) {
  if (!rawValue) return null;
  const key = normalizeKey(rawValue);
  if (cache.has(key)) return cache.get(key);
  const nom = PRESERVATIVE[key];
  if (!nom) { cache.set(key, null); return null; }
  const sol = await db.solutionConservation.findFirst({
    where: { nom: { contains: nom, mode: 'insensitive' }, actif: true },
    select: { id: true },
  });
  const id = sol?.id ?? null;
  cache.set(key, id);
  return id;
}

async function resolveContainer(db, boxId, missionId, createdById) {
  if (!boxId) return null;
  const existing = await db.container.findUnique({
    where: { code: boxId },
    select: { id: true, type: true },
  });
  if (existing) return existing;

  const type     = /^P_/i.test(boxId) ? 'PLAQUE' : 'BOITE';
  const capacity = type === 'PLAQUE' ? 96 : 81;

  return db.container.create({
    data: { code: boxId, type, capacity, missionId, createdById },
    select: { id: true, type: true },
  });
}

/**
 * Nom nettoyé + code dérivé d'une valeur brute de colonne PROJET.
 * Partagé par l'import et la validation à sec : les deux doivent chercher le
 * projet exactement de la même façon, sinon l'aperçu et l'import divergent.
 */
function projetIdentite(projetNom) {
  const nom  = (projetNom || 'IMPORT_AUTO').trim().slice(0, 200);
  const code = nom.toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_-]/g, '').slice(0, 50) || 'IMPORT_AUTO';
  return { nom, code };
}

/**
 * Trouve ou crée un projet à partir du nom extrait de la colonne PROJET.
 *
 * Cloisonnement (`accessibleProjetIds` : null = admin/superviseur, sinon liste
 * des projets dont l'utilisateur est membre) :
 *   - projet existant → doit être dans le périmètre de l'utilisateur ;
 *   - projet absent   → seuls les rôles bypass peuvent le créer. Sans cette
 *     règle, n'importe quel technicien fabriquait des projets hors périmètre
 *     en déposant un fichier, et y écrivait des spécimens.
 */
async function findOrCreateProjet(db, projetNom, logs, accessibleProjetIds) {
  const { nom: nomNettoye, code } = projetIdentite(projetNom);

  let projet = await db.projet.findUnique({ where: { code }, select: { id: true, nom: true } });
  if (!projet) {
    projet = await db.projet.findFirst({
      where: { nom: { equals: nomNettoye, mode: 'insensitive' } },
      select: { id: true, nom: true },
    });
  }
  if (projet) {
    assertProjetAccessible(projet.id, accessibleProjetIds);
    return { projet, created: false };
  }

  if (accessibleProjetIds !== null) {
    throw AppError.forbidden(
      `Projet "${nomNettoye}" inconnu — création réservée aux superviseurs. Demandez sa création, ou corrigez la colonne PROJET.`,
    );
  }

  projet = await db.projet.create({
    data: { code, nom: nomNettoye },
    select: { id: true, nom: true },
  });
  logs.push({ ligne: 0, idTerrain: null, niveau: 'info', code: 'PROJET_CREE', raison: `Projet "${nomNettoye}" (code: ${code}) créé automatiquement` });
  return { projet, created: true };
}

/**
 * Trouve ou crée une mission pour un ordre de mission donné.
 */
async function findOrCreateMission(db, ordreMission, projetId, dateDebut, logs, accessibleProjetIds) {
  let mission = await db.mission.findUnique({
    where: { ordreMission },
    select: { id: true, dateDebut: true, projetId: true },
  });
  if (mission) {
    // `ordreMission` est unique au niveau global : la mission trouvée peut
    // appartenir à un tout autre projet que celui résolu depuis la colonne
    // PROJET. On revalide donc sur le projet réel de la mission.
    assertProjetAccessible(mission.projetId, accessibleProjetIds);
    return { mission, created: false };
  }

  const debut = dateDebut ?? new Date();
  mission = await db.mission.create({
    data: { ordreMission, projetId, dateDebut: debut },
    select: { id: true, dateDebut: true },
  });
  logs.push({
    ligne: 0, idTerrain: null, niveau: 'info', code: 'MISSION_CREEE',
    raison: `Mission "${ordreMission}" créée automatiquement (dateDebut: ${debut.toISOString().split('T')[0]})`,
  });
  return { mission, created: true };
}

/**
 * Normalise un code de localité tel qu'il sera stocké.
 *
 * Une SEULE fonction pour la recherche, la clé de cache et l'insertion : elles
 * divergeaient (recherche sur la valeur brute, stockage sur la valeur tronquée),
 * si bien qu'un code de plus de 10 caractères était écrit en base sous une forme
 * que l'import ne retrouvait jamais au passage suivant — il recréait une
 * localité à chaque mission.
 *
 * `LONGUEUR_MAX_CODE_LOCALITE` suit `Localite.code` (VarChar(50)) ; la convention
 * de terrain (ABC, ABC_001) tient très en deçà, la marge n'existe que pour les
 * fichiers venant de partenaires.
 */
const LONGUEUR_MAX_CODE_LOCALITE = 50;

function normaliserCodeLocalite(code3w) {
  if (!code3w) return null;
  return String(code3w).trim().toUpperCase().slice(0, LONGUEUR_MAX_CODE_LOCALITE) || null;
}

/**
 * Trouve ou crée une localité.
 *
 * Une Localite est une OCCURRENCE de visite : elle appartient à une Mission.
 * Deux missions sur le même village produisent donc deux lignes — voulu, chaque
 * passage ayant ses propres coordonnées relevées et ses propres pièges. Depuis
 * la migration `20260909060000_localite_code_unique_par_mission`, le code est
 * unique PAR MISSION : chacune conserve le sien, et c'est ce code qui permet de
 * relier les passages successifs sur un même lieu.
 *
 * Ordre de résolution :
 *   1. Par code (WHAT_3_WORDS) dans la même mission
 *   2. Par proximité GPS dans la même mission (seuil GPS_THRESHOLD_KM)
 *   3. Création avec le code, le nom, et les coordonnées disponibles
 */
async function findOrCreateLocalite(db, { missionId, code3w, lat, lon, nomCandidat, altitudeM, logs, rn, idTerrain }) {
  const code = normaliserCodeLocalite(code3w);
  if (code3w && code && String(code3w).trim().length > LONGUEUR_MAX_CODE_LOCALITE) {
    logs.push({
      ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau: 'avertissement',
      code: 'VALEUR_TRONQUEE',
      raison: `Code localité trop long (${String(code3w).trim().length} caractères, maximum ${LONGUEUR_MAX_CODE_LOCALITE}) — tronqué à "${code}"`,
    });
  }

  // 1. Matching par code dans la même mission
  if (code) {
    const loc = await db.localite.findFirst({
      where: { missionId, code },
      select: { id: true },
    });
    if (loc) return { localite: loc, created: false };
  }

  // 2. Matching par GPS dans la même mission
  if (lat != null && lon != null) {
    const candidates = await db.localite.findMany({
      where: { missionId, latitude: { not: null }, longitude: { not: null } },
      select: { id: true, nom: true, latitude: true, longitude: true },
    });
    let best = null;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = haversineKm(lat, lon, c.latitude, c.longitude);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    if (best && bestDist <= GPS_THRESHOLD_KM) {
      logs.push({
        ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau: 'info',
        code: 'LOCALITE_MATCHEE_GPS',
        raison: `Localité "${best.nom}" trouvée par GPS à ${(bestDist * 1000).toFixed(0)} m`,
      });
      return { localite: { id: best.id }, created: false };
    }
  }

  // 3. Création
  //
  // Aucune pré-vérification d'unicité n'est nécessaire : le code est unique PAR
  // MISSION, et l'étape 1 vient d'établir qu'il n'existe pas dans celle-ci. Le
  // cas « code déjà pris dans une autre mission » — qui obligeait à créer la
  // localité SANS code, la rendant impossible à relier au même lieu d'une année
  // sur l'autre — a disparu avec l'ancienne contrainte globale.
  const nomToUse = (nomCandidat || code || 'Localité import').slice(0, 200);

  const localite = await db.localite.create({
    data: { missionId, code, nom: nomToUse, latitude: lat, longitude: lon, altitudeM },
    select: { id: true },
  });

  logs.push({
    ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau: 'info',
    code: 'LOCALITE_CREEE',
    raison: `Localité "${nomToUse}" (code: ${code ?? 'sans code'}) créée automatiquement`,
  });
  return { localite, created: true };
}

/**
 * Trouve ou crée une MethodeCollecte pour une localité donnée.
 *
 * Le TypeMethodeCollecte (référentiel CDC, BG, PMT…) doit déjà exister en base.
 * La MethodeCollecte (instance localité+date) est créée si absente.
 *
 * Ordre de résolution :
 *   1. Par (localiteId, typeMethodeId, dateReleve exacte)
 *   2. Par (localiteId, typeMethodeId) — la plus récente
 *   3. Création
 */
/*
 * Date de pose d'un piège : déduite de la date de collecte.
 *
 * Les fichiers IPM ne portent qu'une seule date (DATE_OF_COLLECTION) : c'est le
 * matin où le piège a été RELEVÉ, pas le soir où il a été posé. Elle alimente
 * donc dateReleve, et la pose est déduite à J-1 pour un type nocturne
 * (exposition d'une nuit), le jour même sinon (utils/nuitPiege.js, depuis le
 * 2026-12-10 ; avant, toujours J-1) — sans quoi la durée d'exposition reste inconnue et
 * aucune densité par piège-nuit n'est calculable.
 *
 * Corrigé le 2026-09-16 : la date du fichier alimentait datePose et le relevé
 * était déduit à J+1, ce qui datait toute la base d'un jour trop tard. Une
 * migration a décalé les méthodes existantes ; inverser ce sens sans elle
 * ferait échouer la recherche ci-dessous et dupliquerait chaque méthode.
 */

async function findOrCreateMethode(db, { localiteId, methodCode, rawMethod, dateCol, interieurExterieur, numero, repere, lat, lon, logs, rn, idTerrain }) {
  const logCtx = { ligne: rn, idTerrain: idTerrain || `ligne_${rn}` };

  // ── Résoudre le TypeMethodeCollecte ──
  let typeMethode = null;

  if (methodCode) {
    // Chemin nominal : mapping JS → code exact en base
    typeMethode = await db.typeMethodeCollecte.findUnique({
      where: { code: methodCode },
      select: { id: true, nom: true, nocturne: true },
    });
  }

  if (!typeMethode && rawMethod) {
    // Fallback : recherche floue sur le nom du référentiel
    typeMethode = await db.typeMethodeCollecte.findFirst({
      where: { nom: { contains: rawMethod, mode: 'insensitive' }, actif: true },
      select: { id: true, nom: true, nocturne: true },
    });
    if (typeMethode) {
      logs.push({
        ...logCtx, niveau: 'avertissement', code: 'METHODE_MATCHEE_FUZZY',
        raison: `Méthode "${rawMethod}" non mappée — rattachée à "${typeMethode.nom}" par recherche floue`,
      });
    }
  }

  if (!typeMethode) {
    logs.push({
      ...logCtx, niveau: 'erreur', code: 'TYPE_METHODE_INTROUVABLE',
      raison: `Méthode "${rawMethod ?? methodCode}" introuvable dans le référentiel — ajoutez-la dans le dictionnaire`,
    });
    return null;
  }

  // Cherche une méthode existante
  // NB : la colonne "dateCollecte" a été remplacée par "datePose"/"dateReleve"
  // (migration 20260723000000_methode_pose_releve) — on ne connaît que la date
  // de collecte du fichier IPM : elle vaut dateReleve, la pose est déduite à J-1.
  // L'identité d'un piège est (type, numéro, position) : trois CDC posés sur la
  // même localité la même nuit sont trois pièges distincts, à des dizaines de
  // mètres l'un de l'autre. Sans le numéro, ils fusionnaient en une seule
  // méthode et partageaient donc les mêmes coordonnées.
  const identite = {
    localiteId,
    typeMethodeId: typeMethode.id,
    numero:        numero ?? 1,
    interieurExterieur: interieurExterieur ?? null,
  };

  let methode = null;
  if (dateCol) {
    methode = await db.methodeCollecte.findFirst({
      where: { ...identite, dateReleve: dateCol },
      select: { id: true },
    });
  }
  // Repli réservé aux lignes SANS date : on rattache alors au déploiement le
  // plus récent du même piège plutôt que d'en créer un par ligne.
  // Surtout pas quand une date est fournie — un piège posé deux nuits de suite
  // constitue deux déploiements, et les rabattre sur le premier écrasait la
  // seconde nuit (donc la durée d'exposition et la densité qui en découle).
  if (!methode && !dateCol) {
    methode = await db.methodeCollecte.findFirst({
      where: identite,
      orderBy: { dateReleve: 'desc' },
      select: { id: true },
    });
  }
  if (methode) return { methode, created: false };

  // Créer la méthode de collecte
  methode = await db.methodeCollecte.create({
    data: {
      ...identite,
      datePose:   datePoseDe(dateCol, typeMethode.nocturne),
      dateReleve: dateCol,
      latitude: lat, longitude: lon,
      // Repère de terrain issu de la feuille GPS annexe — il n'existe nulle
      // part ailleurs et c'est lui qui permet de retrouver le piège sur place.
      notes: repere ?? null,
    },
    select: { id: true },
  });
  const dateLabel = dateCol ? dateCol.toISOString().split('T')[0] : 'sans date';
  logs.push({
    ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau: 'info',
    code: 'METHODE_CREEE',
    raison: `Piège "${typeMethode.nom}" n°${identite.numero}`
          + `${identite.interieurExterieur ? ` (${identite.interieurExterieur})` : ''}`
          + ` créé automatiquement (${dateLabel})`,
  });
  return { methode, created: true };
}

// ── Contrôleur principal ─────────────────────────────────────
//
// GARANTIE TRANSACTIONNELLE (ajoutée le 2026-09-09)
// -------------------------------------------------
// Tout l'import — projets, missions, localités, méthodes, containers,
// spécimens ET l'entrée d'audit qui porte l'empreinte du fichier — s'exécute
// dans UNE transaction. Auparavant chaque création partait isolément : une
// coupure réseau ou un plantage au milieu d'un fichier de 1000 lignes laissait
// en base des missions et des localités créées automatiquement, des spécimens
// à moitié importés, et AUCUNE entrée d'audit (écrite en dernier) — donc aucune
// garde contre un ré-import, qui aurait alors dupliqué la première moitié.
// Désormais : soit tout est enregistré, soit rien ne l'est.
//
// Ce que la transaction ne change PAS : une ligne invalide (taxonomie inconnue,
// doublon, position occupée…) reste ignorée et journalisée, sans annuler les
// autres. C'est une donnée refusée, pas une panne — le comportement historique
// est conservé volontairement.
const importMoustiques = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });

  // ── Ré-import du même fichier ──
  // Refusé par défaut : réimporter crée des spécimens en double, que rien ne
  // permet ensuite de distinguer des originaux. `?force=true` laisse la main à
  // l'utilisateur pour les cas légitimes (spécimens supprimés entre-temps).
  const empreinte = empreinteFichier(req.file.buffer);
  const force     = req.query?.force === 'true';
  // Forcer, c'est créer sciemment des doublons indiscernables : décision
  // réservée à qui peut ensuite les assumer (et les supprimer). Jusqu'ici tout
  // technicien pouvait passer `?force=true` à la main.
  if (force && !peutForcerReimport(req.user)) {
    throw AppError.forbidden('Seul un superviseur ou un administrateur peut forcer le ré-import d\'un fichier.');
  }
  if (!force) {
    const precedent = await importAnterieur(empreinte);
    if (precedent) {
      const d = decrireImportAnterieur(precedent);
      return res.status(409).json({
        error: `Ce fichier a déjà été importé le ${d.date.toISOString().slice(0, 10)} par ${d.par}`
             + ` (${d.importes ?? '?'} spécimen(s), mission ${d.ordreMission ?? '?'}).`
             + ' Réimporter créerait des doublons indiscernables.',
        dejaImporte: d,
      });
    }
  }

  const startTime = Date.now();

  // Signature du contenu + plafond de décompression + parsing encapsulé :
  // un fichier corrompu ou déguisé produit une 400 explicite au lieu d'une 500.
  const wb = await chargerClasseurUtilisateur(req.file.buffer);
  const ws = premiereFeuille(wb);
  assertVolumeTraitable(ws);

  const hMap = buildHeaderMap(ws.getRow(1));
  const headerErreur = checkRequiredHeaders(hMap);
  if (headerErreur) return res.status(400).json({ error: headerErreur, colonnes: buildHeaderReport(ws.getRow(1)) });
  const colonnes = buildHeaderReport(ws.getRow(1));

  // Un SEUL parcours de la feuille : collecte des lignes et pré-scan (nom de
  // projet + date de la 1re ligne de données) étaient deux `eachRow` distincts.
  const rows = [];
  let projetNomCandidat = null;
  let dateDebutCandidat = null;
  ws.eachRow((row, rn) => {
    if (rn <= 1) return;
    if (projetNomCandidat === null) {
      projetNomCandidat = toString(cellValue(row, hMap, ...COL.projet)) ?? 'IMPORT_AUTO';
      dateDebutCandidat = toDate(cellValue(row, hMap, ...COL.dateCollecte));
    }
    rows.push({ row, rn });
  });

  // Journal borné : les compteurs restent exacts, seul le détail est tronqué
  // au-delà de MAX_LOGS (cf. nouveauJournal).
  const journal = nouveauJournal();
  const logs    = journal;            // les helpers appellent logs.push(...)
  // Lignes refusées PAR CET IMPORT, pour le fichier « à corriger » rendu avec
  // le résultat. Le recalculer après coup par une nouvelle analyse ne marche
  // pas : les lignes qui viennent d'entrer y seraient vues comme doublons.
  const collecteur = nouveauCollecteur();
  const crees = { projets: [], missions: [], localites: [] };
  // Compte des spécimens réellement créés, par mission — base du journal
  // d'audit émis en fin d'import (une entrée par mission touchée).
  const importParMission = new Map(); // missionId -> { ordreMission, imported }
  const lignesSansDate   = [];        // signalées groupées en fin de parcours
  const registreTubes    = nouveauRegistre();
  // Repères de terrain de la feuille annexe : lus une fois pour tout le fichier.
  const reperesPieges    = lireReperesPieges(wb);
  if (reperesPieges.size) {
    logs.push({
      ligne: 0, idTerrain: null, niveau: 'info', code: 'REPERES_PIEGES',
      raison: `${reperesPieges.size} repère(s) de terrain lus dans la feuille GPS annexe et rattachés aux pièges`,
    });
  }

  const counts = { total: 0, imported: 0, skipped: 0 };
  const userId = req.user?.id ?? null;

  // null pour admin/superviseur (aucun filtre) ; sinon la liste des projets dont
  // l'utilisateur est membre. Résolu une fois pour tout le fichier, hors
  // transaction (lecture pure, indépendante de ce qui va être écrit).
  const accessibleProjetIds = await getAccessibleProjetIds(req.user?.id, req.user?.role);

  // ═══════════════════════════════════════════════════════════════
  //  Tout ce qui écrit passe par `tx` — jamais par `prisma`.
  // ═══════════════════════════════════════════════════════════════
  try {
    await prisma.$transaction(async (tx) => {
      // Caches pour éviter les requêtes répétées
      const projetCache    = new Map();
      const missionCache   = new Map();
      const localiteCache  = new Map();
      const methodeCache   = new Map();
      const taxoCache      = new Map();
      const containerCache = new Map();
      const solutionCache  = new Map();
      // positions occupées par container, partagé entre le chemin split-plaque
      // et le chemin normal — sans ça, un container référencé par N lignes
      // relance N fois la même requête `findMany` des positions occupées.
      const positionsCache = new Map();

      // ── Tampon d'insertion ──────────────────────────────────────
      // L'ancien code faisait UN `create()` par spécimen : 1000 lignes = 1000
      // aller-retours réseau, et jusqu'à 96 de plus par ligne « split plaque ».
      // On accumule ici et on vide par lots de TAILLE_LOT_INSERT via
      // `createMany`, soit ~2 requêtes pour 1000 spécimens.
      const enAttente = [];

      const viderLot = async () => {
        while (enAttente.length) {
          const lot = enAttente.splice(0, TAILLE_LOT_INSERT);
          // createManyAndReturn : les identifiants servent à écrire la
          // première détermination de chaque spécimen (2026-12-10).
          const crees = await tx.moustique.createManyAndReturn({
            data: lot,
            select: { id: true, taxonomieId: true },
            // Filet : les doublons sont déjà écartés en mémoire avant d'arriver
            // ici (idTerrainsParLocalite + positionsCache). `skipDuplicates` évite
            // qu'un import CONCURRENT ayant écrit les mêmes identifiants ne
            // fasse échouer la requête sur un P2002 brut.
            skipDuplicates: true,
          });
          const count = crees.length;
          if (count !== lot.length) {
            // Un écart signifie qu'un autre import a écrit les mêmes
            // identifiants pendant le traitement. Plutôt que de perdre
            // silencieusement des spécimens (l'utilisateur lirait « 500
            // importés » pour 497 en base), on annule tout : la transaction est
            // là pour ça.
            throw AppError.conflict(
              `Conflit d'identifiants détecté pendant l'écriture (${lot.length - count} ligne(s)) — `
              + "un autre import portant les mêmes identifiants terrain s'est exécuté en parallèle. "
              + 'Aucune donnée n\'a été enregistrée : relancez l\'import.',
            );
          }
          await premieresDeterminations(tx, 'moustique', crees, userId);
        }
      };

      // ── Identifiants terrain déjà pris, PAR LOCALITÉ ────────────
      // Le périmètre d'unicité de `idTerrain` est la localité et non la base
      // entière (migration `20260909070000_specimen_id_terrain_unique_par_localite`) :
      // le terrain numérote <CODE_LOCALITE>_<n> et repart à 1 à chaque mission,
      // donc « ABC_001 » existe légitimement une fois par passage sur le lieu.
      // Un pré-chargement global rejetait toute nouvelle mission sur une
      // localité déjà visitée.
      //
      // Chargement paresseux : un fichier référence quelques localités, on paie
      // une requête par localité au lieu d'une par ligne. Le Set sert ensuite
      // aussi à détecter les doublons INTRA-fichier (il est alimenté à chaque
      // ligne mise en attente).
      const idTerrainsParLocalite = new Map(); // localiteId -> Set<idTerrain>

      const idTerrainsDeLocalite = async (localiteId) => {
        if (!idTerrainsParLocalite.has(localiteId)) {
          const pris = await tx.moustique.findMany({
            where: { localiteId, idTerrain: { not: null } },
            select: { idTerrain: true },
          });
          idTerrainsParLocalite.set(localiteId, new Set(pris.map((r) => r.idTerrain)));
        }
        return idTerrainsParLocalite.get(localiteId);
      };

      for (const { row, rn } of rows) {
        counts.total++;
        const idTerrainBrut = toString(cellValue(row, hMap, ...COL.idTerrain));
        const ordreMission  = toString(cellValue(row, hMap, ...COL.ordreMission));

        const addLog = (niveau, code, raison) => {
          if (niveau === 'erreur') counts.skipped++;
          logs.push({ ligne: rn, idTerrain: idTerrainBrut || `ligne_${rn}`, niveau, code, raison });
          collecteur.signaler(rn, niveau, code, raison);
        };

        // Tronqué au gabarit de la colonne (VarChar(50)) AVANT toute
        // comparaison d'unicité : sans ça, deux identifiants distincts au-delà
        // du 50e caractère devenaient un doublon à l'insertion, détecté trop
        // tard (et fatal pour tout un lot).
        const idTerrain = tronquer(idTerrainBrut, 'idTerrain', addLog);

        // Filet par ligne : toute exception non prévue (helper findOrCreate* qui
        // throw, coupure DB ponctuelle…) est isolée ici. On journalise la ligne
        // en erreur et on continue sur les suivantes.
        try {
        // ── 1. Projet + Mission ──
        if (!ordreMission) { addLog('erreur', 'MISSION_MANQUANTE', 'MISSION_ORDER_NUMBER manquant'); continue; }

        if (!missionCache.has(ordreMission)) {
          const projetNomLigne = toString(cellValue(row, hMap, ...COL.projet)) ?? projetNomCandidat ?? 'IMPORT_AUTO';
          const projetCacheKey = projetNomLigne.toUpperCase().replace(/\s+/g, '_');
          const dateColLigne   = toDate(cellValue(row, hMap, ...COL.dateCollecte)) ?? dateDebutCandidat;

          if (!projetCache.has(projetCacheKey)) {
            // Un refus d'accès est mis en cache comme un succès : sans ça, un
            // fichier de 1000 lignes sur un projet interdit relançait 1000 fois la
            // même requête pour reproduire le même refus.
            try {
              const { projet, created } = await findOrCreateProjet(tx, projetNomLigne, logs, accessibleProjetIds);
              projetCache.set(projetCacheKey, projet);
              if (created) crees.projets.push({ nom: projet.nom });
            } catch (err) {
              if (err.name === 'AppError' && err.statusCode === 403) {
                projetCache.set(projetCacheKey, { refus: err.message });
              } else {
                throw err;
              }
            }
          }
          const projet = projetCache.get(projetCacheKey);
          if (projet.refus) { addLog('erreur', 'ACCES_REFUSE', projet.refus); continue; }

          const { mission, created } = await findOrCreateMission(tx, ordreMission, projet.id, dateColLigne, logs, accessibleProjetIds);
          missionCache.set(ordreMission, mission);
          if (created) crees.missions.push({ ordreMission });
        }
        const mission = missionCache.get(ordreMission);
        if (!importParMission.has(mission.id)) {
          importParMission.set(mission.id, { ordreMission, imported: 0 });
        }

        // ── 2. Localité ──
        const code3w     = toString(cellValue(row, hMap, ...COL.code3w));
        const lat        = toFloat(cellValue(row, hMap, ...COL.latitude));
        const lon        = toFloat(cellValue(row, hMap, ...COL.longitude));
        const altitudeM  = toFloat(cellValue(row, hMap, ...COL.altitude));
        const nomLoc     = parseLocationNom(toString(cellValue(row, hMap, ...COL.nomLocalite)));

        // Clé de cache : code si disponible, sinon GPS arrondi.
        // La clé est bâtie sur le code NORMALISÉ (celui qui sera réellement
        // stocké) — sinon deux écritures d'un même code résolvant vers la même
        // valeur en base ouvrent deux entrées de cache, puis deux insertions,
        // et depuis l'unicité par mission la seconde ferait échouer l'import.
        const codeLocalite = normaliserCodeLocalite(code3w);
        const locCacheKey = codeLocalite
          ? `${mission.id}_CODE_${codeLocalite}`
          : `${mission.id}_GPS_${lat?.toFixed(4) ?? 'x'}_${lon?.toFixed(4) ?? 'x'}`;

        if (!localiteCache.has(locCacheKey)) {
          const { localite, created } = await findOrCreateLocalite(tx, {
            missionId: mission.id, code3w, lat, lon,
            nomCandidat: nomLoc, altitudeM,
            logs, rn, idTerrain,
          });
          localiteCache.set(locCacheKey, localite);
          if (created) crees.localites.push({ nom: nomLoc || code3w || 'Localité' });
        }
        const localite = localiteCache.get(locCacheKey);

        if (!localite) {
          addLog('erreur', 'LOCALITE_INTROUVABLE', `Localité code "${code3w}" introuvable et impossible à créer`);
          continue;
        }

        // ── 3. Méthode de collecte ──
        const rawMethod  = toString(cellValue(row, hMap, ...COL.methode));
        const methodCode = COLLECTION_METHOD[normalizeKey(rawMethod)] ?? null;
        const dateCol    = toDate(cellValue(row, hMap, ...COL.dateCollecte));
        const rawIntExt  = normalizeKey(cellValue(row, hMap, ...COL.interieurExterieur));
        const intExt     = INTERIEUR_EXTERIEUR[rawIntExt] ?? null;
        if (rawIntExt && !intExt) {
          addLog('avertissement', 'POSITION_PIEGE_INVALIDE',
            `Valeur OUTDOORS_INDOORS "${rawIntExt}" non reconnue — position du piège laissée vide`);
        }
        // Une date absente n'était signalée nulle part : le spécimen entrait avec
        // dateCollecte = null, la méthode sans date de pose ni de relevé, en
        // silence. Collecté ici, signalé une seule fois en fin de parcours — une
        // colonne entièrement vide produirait sinon un message par ligne.
        if (!dateCol) lignesSansDate.push(rn);
        // ── Identité du piège, depuis CATCH_ID ──
        // CATCH_ID = code + numéro. La position intérieur/extérieur appartient à
        // OUTDOORS_INDOORS et NON à CATCH_ID (règle SOP) ; on tolère les
        // HLC_EXT_1 présents dans les fichiers, mais on le signale.
        const rawCatch = toString(cellValue(row, hMap, ...COL.piege));
        const catchId  = parseCatchId(rawCatch);
        const numero   = catchId.numero ?? 1;

        if (catchId.position) {
          if (intExt && catchId.position !== intExt) {
            addLog('avertissement', 'PIEGE_POSITION_DIVERGENTE',
              `CATCH_ID "${rawCatch}" indique "${catchId.position}" alors que OUTDOORS_INDOORS indique "${intExt}" — c'est OUTDOORS_INDOORS qui fait foi`);
          } else if (!intExt) {
            addLog('avertissement', 'PIEGE_POSITION_DANS_CATCH_ID',
              `CATCH_ID "${rawCatch}" porte la position du piège — elle devrait figurer dans OUTDOORS_INDOORS`);
          }
        }
        // Le code porté par CATCH_ID doit désigner le même type que COLLECTION_METHOD.
        const codeDepuisCatch = catchId.code ? (COLLECTION_METHOD[normalizeKey(catchId.code)] ?? null) : null;
        if (codeDepuisCatch && methodCode && codeDepuisCatch !== methodCode) {
          addLog('avertissement', 'PIEGE_TYPE_DIVERGENT',
            `CATCH_ID "${rawCatch}" désigne le type "${codeDepuisCatch}" alors que COLLECTION_METHOD indique "${methodCode}" — c'est COLLECTION_METHOD qui fait foi`);
        }

        // La position ET le numéro font partie de l'identité du piège : HLC_1
        // intérieur et HLC_1 extérieur sont deux pièges, CDC_1 et CDC_2 aussi.
        const positionPiege = intExt ?? catchId.position ?? null;
        const methKey    = `${localite.id}_${methodCode}_${numero}_${positionPiege ?? 'na'}_${dateCol?.toISOString().split('T')[0] ?? 'nodate'}`;

        if (!methodeCache.has(methKey)) {
          const result = await findOrCreateMethode(tx, {
            localiteId: localite.id, methodCode, rawMethod, dateCol,
            interieurExterieur: positionPiege, numero,
            repere: reperesPieges.get(clePiege(rawCatch)) ?? null,
            lat, lon, logs, rn, idTerrain,
          });
          methodeCache.set(methKey, result?.methode ?? null);
        }
        const methode = methodeCache.get(methKey);
        if (!methode) { counts.skipped++; continue; }

        // Lu ici et non plus au § 6 : le verdict « puits témoin » se prend
        // AVANT le contrôle taxonomique, puisqu'il en dispense.
        const boxId = toString(cellValue(row, hMap, ...COL.container));

        // ── 4. Taxonomie ──
        // Deux formats acceptés : nom scientifique complet, ou colonnes GENUS
        // [+ SPECIES] — cf. resolveTaxonInput pour la règle de priorité.
        const sciName = toString(cellValue(row, hMap, ...COL.nomScientifique));
        const { genus, species, qualificatif, conflit } = resolveTaxonInput({
          genus:          toString(cellValue(row, hMap, ...COL.genre)),
          species:        toString(cellValue(row, hMap, ...COL.espece)),
          scientificName: sciName,
        });
        // Libellé lisible dans les logs, quelle que soit la source utilisée.
        const taxoLabel = sciName || [genus, species].filter(Boolean).join(' ') || '(vide)';
        if (conflit) {
          addLog('avertissement', 'TAXO_SOURCES_DIVERGENTES',
            `Genre divergent entre colonnes : GENUS="${conflit.genreColonne}" vs SCIENTIFIC_NAME="${conflit.genreNomScientifique}" — la colonne GENUS fait foi`);
        }
        // Puits témoin : la ligne décrit un puits vide, pas un spécimen. On
        // ne cherche donc aucune taxonomie et on ne crée aucune ligne — la
        // signaler en `info` plutôt qu'en `erreur` change le verdict du
        // fichier entier, puisque seules les erreurs comptent comme échec.
        if (estPuitsTemoin(boxId, cellValue(row, hMap, ...COL.position), genus)) {
          addLog('info', 'PUITS_TEMOIN',
            `Puits ${POSITION_TEMOIN} — témoin négatif du protocole, aucun spécimen attendu`);
          counts.skipped++;
          continue;
        }

        const taxoKey = `${genus}_${species}_${qualificatif ?? ''}`;
        if (!taxoCache.has(taxoKey)) {
          const t = await resoudreTaxonomie(tx, genus, species, qualificatif);
          taxoCache.set(taxoKey, t);
          // Un message par nom scientifique distinct, pas par ligne.
          for (const m of messagesResolutionTaxo(t, { taxoLabel, species, qualificatif })) {
            logs.push({ ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, ...m });
          }
        }
        const taxo = taxoCache.get(taxoKey);
        if (!taxo) {
          addLog('erreur', 'TAXONOMIE_INTROUVABLE', await messageTaxonomieIntrouvable(tx, taxoLabel, genus, species));
          continue;
        }

        // ── 5. Mapper les champs biologiques ──
        const rawStade  = normalizeKey(cellValue(row, hMap, ...COL.stade));
        const rawSexe   = normalizeKey(cellValue(row, hMap, ...COL.sexe));
        const rawBlood  = normalizeKey(cellValue(row, hMap, ...COL.repasSang));
        const rawOrgane = normalizeKey(cellValue(row, hMap, ...COL.organePreleve));
        const rawPres   = normalizeKey(cellValue(row, hMap, ...COL.solution));

        const rawParite = normalizeKey(cellValue(row, hMap, ...COL.parite));
        // Valeur brute, non normalisée : c'est une heure Excel (objet Date), que
        // normalizeKey détruirait en la passant par String().
        const rawHeure       = cellValue(row, hMap, ...COL.trancheHoraire);
        const trancheHoraire = parseTrancheHoraire(rawHeure);
        if (rawHeure != null && rawHeure !== '' && !trancheHoraire) {
          addLog('avertissement', 'TRANCHE_HORAIRE_INVALIDE',
            `Valeur TIME_OF_COLLECTION "${rawHeure instanceof Date ? rawHeure.toISOString().slice(11, 16) : rawHeure}" hors des créneaux d'une nuit (18h→06h) — créneau laissé vide`);
        }

        const stade         = tronquer(LIFESTAGE[rawStade] ?? null, 'stade', addLog);
        const sexe          = SEX[rawSexe]             ?? 'inconnu';
        const repasSang     = BLOOD_MEAL[rawBlood]     ?? 'NC';
        const organePreleve = tronquer(ORGANISM_PART[rawOrgane] ?? null, 'organePreleve', addLog);
        const solutionId    = await resolveSolution(tx, rawPres, solutionCache);

        // ── Parité ──
        // Une valeur non reconnue est signalée plutôt que silencieusement perdue :
        // c'est un critère de dissection, jamais une saisie approximative.
        const parite = tronquer(PARITE[rawParite] ?? null, 'parite', addLog);
        if (rawParite && !parite) {
          addLog('avertissement', 'PARITE_INVALIDE',
            `Valeur PARITY "${rawParite}" non reconnue — parité laissée vide (attendu : Nullipare/NP ou Pare/P)`);
        }
        // La parité se lit sur les ovaires : elle n'a pas de sens hors femelle.
        if (parite && sexe !== 'F') {
          addLog('avertissement', 'PARITE_HORS_FEMELLE',
            `Parité "${parite}" renseignée sur un spécimen de sexe "${sexe}" — la parité s'observe sur les ovaires`);
        }

        // NUMBER ≤ 0 ou non numérique → 1 : jamais de compte négatif/zéro stocké.
        const rawNombre    = cellValue(row, hMap, ...COL.nombre);
        const parsedNombre = parseInt(rawNombre ?? 1);
        const nombre       = Number.isFinite(parsedNombre) && parsedNombre > 0 ? parsedNombre : 1;
        if (rawNombre != null && rawNombre !== '' && parsedNombre !== nombre) {
          addLog('avertissement', 'NOMBRE_INVALIDE', `Valeur NUMBER "${rawNombre}" invalide (≤ 0 ou non numérique) — ramené à 1`);
        }
        const notes  = toString(cellValue(row, hMap, ...COL.notes));

        // ── 5c. Protocole tube (avertissement, cf. validateMoustiques) ──
        enregistrerTube(registreTubes, {
          box: toString(cellValue(row, hMap, ...COL.container)),
          tube: toString(cellValue(row, hMap, ...COL.position)),
          estBoite: !/^P_/i.test(toString(cellValue(row, hMap, ...COL.container)) ?? ''),
          individus: nombre, rn,
          dims: {
            espece:   [genus, species].filter(Boolean).join(' ') || null,
            piege:    toString(cellValue(row, hMap, ...COL.piege)),
            sexe:     toString(cellValue(row, hMap, ...COL.sexe)),
            sang:     toString(cellValue(row, hMap, ...COL.repasSang)),
            localite: code3w ?? nomLoc,
            date:     dateCol ? dateCol.toISOString().slice(0, 10) : null,
          },
        });

        // ── 6. Container ──
        let position = tronquer(toString(cellValue(row, hMap, ...COL.position)), 'position', addLog);
        let containerId = null;
        let containerType = null;

        if (boxId) {
          if (!containerCache.has(boxId)) {
            const c = await resolveContainer(tx, boxId, mission.id, userId);
            containerCache.set(boxId, c ?? null);
          }
          const container = containerCache.get(boxId);
          containerId   = container?.id   ?? null;
          containerType = container?.type ?? null;
        }

        // Positions déjà occupées dans ce container — chargées UNE fois par
        // container, partagées entre le chemin split (6a) et le chemin normal (6b).
        const chargerPositions = async () => {
          if (!positionsCache.has(containerId)) {
            const occupiedRows = await tx.moustique.findMany({
              where: { containerId, position: { not: null } },
              select: { position: true, idTerrain: true },
            });
            positionsCache.set(containerId, new Map(occupiedRows.map((r) => [r.position, r.idTerrain])));
          }
          return positionsCache.get(containerId);
        };

        // ── 6a. PLAQUE + nombre > 1 → split automatique ──────────────
        if (containerId && containerType === 'PLAQUE' && nombre > 1) {
          const occupiedMap   = await chargerPositions();
          const freePositions = freePlaquePositions(occupiedMap);

          if (freePositions.length < nombre) {
            addLog('erreur', 'POSITION_INSUFFISANTE',
              `Pas assez de positions libres dans "${boxId}" — ${freePositions.length} libre(s) pour ${nombre} individu(s) demandé(s)`);
            continue;
          }

          const positionsToUse = freePositions.slice(0, nombre);

          // Identifiants dérivés (SERIE-A1, SERIE-A2…). L'ancien code testait
          // leur unicité par UN `findUnique` par puits — jusqu'à 95 requêtes
          // pour une seule ligne. Un seul `findMany` suffit.
          //
          // Le préfixe est raccourci si nécessaire pour que l'identifiant dérivé
          // tienne dans la colonne (VarChar(50)) : le tronquer après coup aurait
          // fusionné deux puits distincts sur le même identifiant.
          const splitIds = new Map(); // position -> idTerrain dérivé (ou null)
          if (idTerrain) {
            const suffixeMax = Math.max(...positionsToUse.map((p) => p.length)) + 1;
            const base = idTerrain.slice(0, LONGUEURS_MAX.idTerrain - suffixeMax);
            for (const pos of positionsToUse) splitIds.set(pos, `${base}-${pos}`);
          } else {
            for (const pos of positionsToUse) splitIds.set(pos, null);
          }

          // Identifiants déjà pris DANS CETTE LOCALITÉ (base + lignes déjà mises
          // en attente pour ce fichier). Le jeu est déjà chargé, plus aucune
          // requête ici — l'ancien code faisait un `findUnique` par puits.
          const prisIci = await idTerrainsDeLocalite(localite.id);

          let splitOk = 0;
          const positionsCreees = [];
          for (const pos of positionsToUse) {
            const splitId = splitIds.get(pos);
            if (splitId && prisIci.has(splitId)) {
              logs.push({ ligne: rn, idTerrain: splitId, niveau: 'avertissement',
                code: 'DOUBLON', raison: `"${splitId}" déjà importé dans cette localité — position ${pos} ignorée` });
              continue;
            }
            enAttente.push({
              idTerrain:    splitId,
              methodeId:    methode.id,
              localiteId:   localite.id,
              taxonomieId:  taxo.id,
              nombre:       1,
              sexe, stade, parite, trancheHoraire, repasSang, organePreleve, solutionId,
              containerId,
              position:     pos,
              dateCollecte: dateCol,
              notes,
            });
            splitOk++;
            positionsCreees.push(pos);
            // Marquer position et identifiant comme pris pour les lignes suivantes
            occupiedMap.set(pos, splitId);
            if (splitId) prisIci.add(splitId);
          }

          counts.imported += splitOk;
          importParMission.get(mission.id).imported += splitOk;
          if (splitOk > 0) {
            logs.push({ ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau: 'info',
              code: 'SPLIT_PLAQUE',
              raison: `Split: ${splitOk}/${nombre} individu(s) créé(s) aux positions ${positionsCreees.join(', ')} dans "${boxId}"` });
          }
          if (enAttente.length >= TAILLE_LOT_INSERT) await viderLot();
          continue; // passer à la ligne suivante
        }
        // ─────────────────────────────────────────────────────────────

        // ── 6b. PLAQUE normale (nombre = 1) ou BOITE ──
        if (containerId) {
          // Reste ici le cas d'une ligne H12 QUI PORTE une taxonomie : le puits
          // témoin, lui, a déjà été écarté au § 4. Un vrai spécimen annoncé sur
          // le puits témoin est une erreur de saisie — on l'importe, sans lui
          // attribuer une position qui doit rester vide.
          if (containerType === 'PLAQUE' && position === POSITION_TEMOIN) {
            addLog('avertissement', 'TEMOIN_H12',
              `Position ${POSITION_TEMOIN} réservée au témoin négatif (SOP) — spécimen importé sans position assignée`);
            position = null;
          }

          if (position) {
            const occupiedMap = await chargerPositions();
            if (occupiedMap.has(position)) {
              addLog('erreur', 'POSITION_OCCUPEE',
                `Position "${position}" déjà occupée dans "${boxId}" par ${occupiedMap.get(position) ?? '(sans idTerrain)'}`);
              continue;
            }
          }
        }

        // ── 7. Unicité idTerrain, DANS LA LOCALITÉ ──
        // Le même numéro de tube sur une autre localité (ou sur le même lieu à
        // une autre mission, qui est une autre ligne Localite) n'est PAS un
        // doublon : le terrain repart à 1 à chaque passage.
        const idTerrainsIci = await idTerrainsDeLocalite(localite.id);
        if (idTerrain && idTerrainsIci.has(idTerrain)) {
          addLog('erreur', 'DOUBLON',
            `idTerrain "${idTerrain}" déjà utilisé dans cette localité — ligne ignorée`);
          continue;
        }

        // ── 8. Mettre le moustique en file d'insertion ──
        enAttente.push({
          idTerrain,
          methodeId:    methode.id,
          localiteId:   localite.id,
          taxonomieId:  taxo.id,
          nombre,
          sexe,
          stade,
          parite,
          trancheHoraire,
          repasSang,
          organePreleve,
          solutionId,
          containerId,
          position,
          dateCollecte: dateCol,
          notes,
        });
        counts.imported++;
        importParMission.get(mission.id).imported++;
        // Tient à jour les caches en mémoire pour les lignes suivantes du même
        // fichier (doublon idTerrain / position occupée détectés sans requête).
        if (idTerrain) idTerrainsIci.add(idTerrain);
        if (containerId && position) positionsCache.get(containerId)?.set(position, idTerrain);

        if (enAttente.length >= TAILLE_LOT_INSERT) await viderLot();
        } catch (rowErr) {
          // Filet par ligne ouvert en début de boucle : la ligne est perdue mais
          // l'import continue sur les suivantes.
          if (rowErr.name === 'AppError' && rowErr.statusCode === 403) {
            // Cloisonnement projet (mission rattachée à un projet hors périmètre) :
            // ce n'est pas un incident technique, on le nomme comme tel.
            addLog('erreur', 'ACCES_REFUSE', rowErr.message);
          } else if (rowErr.name === 'AppError') {
            // Conflit d'écriture (cf. viderLot) : la transaction est déjà
            // compromise, on ne peut pas « continuer sur la ligne suivante ».
            throw rowErr;
          } else if (rowErr.code && /^P\d{4}$/.test(rowErr.code)) {
            // Erreur Prisma : sous PostgreSQL elle avorte la transaction, toute
            // requête ultérieure échouerait de toute façon. On remonte.
            throw rowErr;
          } else {
            addLog('erreur', 'ERREUR_LIGNE', `Erreur inattendue sur la ligne : ${rowErr.message}`);
          }
        }
      }

      // Dernier lot partiel
      await viderLot();

      // ── Journal d'audit ──
      // Écrit DANS la transaction : c'est cette entrée qui porte l'empreinte du
      // fichier et bloque un ré-import. L'écrire après coup laissait une fenêtre
      // où les spécimens existaient sans leur garde.
      //
      // Une entrée par mission touchée, et non par spécimen : un import de 1000
      // lignes ne doit pas noyer audit_logs sous 1000 entrées. Rattaché à la
      // mission (entityId) parce que c'est la question à laquelle le journal doit
      // répondre : « qui a importé quoi dans cette mission, et quand ».
      const dureeAudit = Number(((Date.now() - startTime) / 1000).toFixed(1));
      const lignesAudit = [...importParMission].map(([missionId, info]) => buildAuditData({
        req,
        action:   ACTIONS.CREATE,
        entity:   'ImportMoustiques',
        entityId: missionId,
        newValues: {
          fichier:       req.file?.originalname ?? null,
          // Empreinte du contenu : c'est elle qui bloquera un ré-import.
          empreinte,
          // Tracé : `?force=true` contourne la garde anti-ré-import. Sans cette
          // trace, un doublon volontaire était indiscernable d'un premier import.
          force,
          ordreMission:  info.ordreMission,
          importes:      info.imported,
          lignesFichier: counts.total,
          ignorees:      counts.skipped,
          dureeSec:      dureeAudit,
          creesAuto: {
            projets:   crees.projets.map(p => p.nom),
            missions:  crees.missions.map(m => m.ordreMission),
            localites: crees.localites.length,
          },
        },
      }));
      if (lignesAudit.length) await tx.auditLog.createMany({ data: lignesAudit });
    }, { timeout: TX_TIMEOUT_MS, maxWait: TX_MAXWAIT_MS });
  } catch (err) {
    if (err.name === 'AppError') throw err;
    // Toute autre panne (coupure DB, dépassement du délai de transaction…) :
    // la transaction a été annulée, rien n'a été écrit. On le DIT — un message
    // générique laissait l'utilisateur ignorer si sa base était à moitié remplie.
    console.error('[import] Transaction annulée :', err?.code ?? '', err?.message ?? err);
    throw AppError.internal(
      `Import interrompu : ${messageErreurBdd(err, 'transaction import')}. `
      + "Aucune donnée n'a été enregistrée (annulation complète) — corrigez le fichier puis relancez.",
    );
  }

  // Diffusion SSE une seule fois, après validation de la transaction.
  if (importParMission.size) notifierActivite(userId);

  for (const t of tubesHorsProtocole(registreTubes)) {
    logs.push({
      ligne: t.lignes[0], idTerrain: t.tube, niveau: 'avertissement',
      code: 'TUBE_HORS_PROTOCOLE',
      raison: `${t.raison} Lignes : ${compacterLignes(t.lignes)}.`,
    });
  }

  if (lignesSansDate.length) {
    logs.push({
      ligne: lignesSansDate[0], idTerrain: null, niveau: 'avertissement', code: 'DATE_MANQUANTE',
      raison: `DATE_OF_COLLECTION vide sur ${lignesSansDate.length} ligne(s) (${compacterLignes(lignesSansDate)}) — spécimens enregistrés sans date, pièges sans durée d'exposition`,
    });
  }

  // ── Résumé final ──
  const dureeSec = ((Date.now() - startTime) / 1000).toFixed(1);

  // `resume` est tenu à la volée par le journal : il reste exact même si le
  // détail des messages a été tronqué (cf. nouveauJournal).
  const resume = journal.resume;
  const entrees = journal.finaliser();

  const errors = entrees
    .filter(l => l.niveau === 'erreur')
    .map(l => ({ ligne: l.ligne, idTerrain: l.idTerrain, raison: l.raison }));

  // Fichier des lignes refusées, joint au résultat (base64). Produit ici, à
  // partir du verdict de l'import lui-même, la feuille n'étant plus relue.
  // Au-delà du plafond on s'abstient : une réponse JSON de dizaines de Mo
  // gèlerait le navigateur — l'écran renvoie alors vers l'analyse.
  let fichierACorriger = null;
  if (collecteur.lignesEnErreur().length) {
    reduireAuxLignesACorriger(ws, hMap, collecteur);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    if (buffer.length <= MAX_OCTETS_FICHIER_A_CORRIGER) {
      fichierACorriger = {
        nom:     nomFichierACorriger(req.file.originalname),
        lignes:  collecteur.lignesEnErreur().length,
        base64:  buffer.toString('base64'),
      };
    }
  }

  return res.json({
    message: `Import terminé — ${counts.imported} spécimen(s) importé(s), ${counts.skipped} ignoré(s) sur ${counts.total}`,
    total:    counts.total,
    imported: counts.imported,
    skipped:  counts.skipped,
    dureeSec,
    resume,
    colonnes,
    crees,
    logs: entrees,
    logsTronques: journal.omis,
    errors,
    fichierACorriger,
  });
};

// Colonnes du modèle Excel téléchargeable.
//
// Doit rester un sous-ensemble de FIELD_COLUMNS (vérifié par test) : le template
// ne proposait ni GPS, ni NUMBER, ni REMARKS, si bien qu'un utilisateur suivant
// scrupuleusement le modèle fourni ne pouvait PAS transmettre de coordonnées —
// et sans GPS l'appariement de localité par proximité ne s'exécute jamais.
//
// `requis` = colonne exigée par checkRequiredHeaders (la colonne doit exister ;
// la cellule peut rester vide sur une ligne donnée, sauf MISSION_ORDER_NUMBER
// qui est le seul champ obligatoire ligne par ligne).
const TEMPLATE_COLUMNS = [
  // — Rattachement —
  { header: 'SERIES',               key: 'series',  width: 22, requis: true,  note: 'Identifiant terrain unique — ex : MPM-2024-0001' },
  { header: 'MISSION_ORDER_NUMBER', key: 'mission', width: 24, requis: true,  note: 'Ordre de mission — obligatoire sur chaque ligne' },
  { header: 'PROJET',               key: 'projet',  width: 20, requis: false, note: 'Nom ou code projet (créé automatiquement par un superviseur)' },
  // — Localisation —
  { header: 'COLLECTION_LOCATION',  key: 'lieu',    width: 34, requis: false, note: 'Lieu, du plus large au plus fin : Région | District | Commune | Fokontany' },
  // Le code identifie le LIEU et doit rester STABLE d'une mission à l'autre :
  // c'est lui qui permet de relier les passages successifs sur un même point de
  // collecte. Il est unique à l'intérieur d'une mission, jamais entre missions.
  { header: 'WHAT_3_WORDS',         key: 'w3w',     width: 20, requis: false, note: 'Code du LIEU, à réutiliser tel quel aux missions suivantes — ex : ABC ou ABC_001. Un code what3words (///a.b.c) est aussi accepté' },
  { header: 'DECIMAL_LATITUDE',     key: 'lat',     width: 16, requis: false, note: 'Latitude décimale (Sud = négatif) — ex : -18.9137' },
  { header: 'DECIMAL_LONGITUDE',    key: 'lon',     width: 16, requis: false, note: 'Longitude décimale — ex : 47.5361' },
  { header: 'ELEVATION',            key: 'alt',     width: 12, requis: false, note: 'Altitude en mètres — ex : 1250' },
  // — Collecte —
  { header: 'DATE_OF_COLLECTION',   key: 'date',    width: 20, requis: false, note: 'Format YYYY-MM-DD — ex : 2024-03-15' },
  { header: 'COLLECTION_METHOD',    key: 'method',  width: 26, requis: false, note: '' /* rempli depuis le référentiel */ },
  { header: 'OUTDOORS_INDOORS',     key: 'intExt',  width: 18, requis: false, note: 'Position du piège : INDOORS (intérieur) | OUTDOORS (extérieur)' },
  { header: 'TIME_OF_COLLECTION',   key: 'heure',   width: 20, requis: false, note: 'Protocoles horodatés (HLC) : heure de FIN du créneau d\'une heure. 19:00 = créneau 18h–19h. Nuit 18h→06h' },
  // — Taxonomie —
  { header: 'SCIENTIFIC_NAME',      key: 'taxo',    width: 28, requis: true,  note: 'Genre Espèce — ex : Anopheles gambiae. "sp." = espèce non déterminée' },
  // GENUS/SPECIES sont PRIORITAIRES sur SCIENTIFIC_NAME (aucun parsing, donc
  // aucune ambiguïté sur les sous-genres et les suffixes). Elles étaient lues
  // mais absentes du modèle : l'utilisateur ne pouvait pas emprunter la voie
  // que l'import lui-même préfère.
  { header: 'GENUS',                key: 'genre',   width: 18, requis: false, note: 'Genre seul. Prioritaire sur SCIENTIFIC_NAME si les deux sont remplis' },
  { header: 'SPECIES',              key: 'espece',  width: 18, requis: false, note: 'Épithète spécifique seule — ex : gambiae. Laisser vide si non déterminée' },
  // — Biologie —
  { header: 'NUMBER',               key: 'nombre',  width: 10, requis: false, note: 'Effectif (défaut 1). Sur une plaque, > 1 répartit automatiquement 1 individu par puits' },
  { header: 'SEX',                  key: 'sex',     width: 12, requis: false, note: 'FEMALE | MALE | UNKNOWN' },
  { header: 'LIFESTAGE',            key: 'stage',   width: 14, requis: false, note: 'ADULT | LARVA | NYMPH | EGG' },
  { header: 'BLOOD_MEAL',           key: 'blood',   width: 14, requis: false, note: 'N (non gorgé) | G (gorgé) | Gr (gravide) | SGr (semi-gravide) | NC' },
  { header: 'PARITY',               key: 'parite',  width: 14, requis: false, note: 'Femelles uniquement (dissection ovarienne) : Nullipare | Pare. NP/P et les échelles fines (paucipare, multipare → Pare) sont acceptés' },
  { header: 'ORGANISM_PART',        key: 'organe',  width: 16, requis: false, note: 'WHOLE_ORGANISM | HEAD | THORAX | ABDOMEN' },
  // — Conservation —
  { header: 'PRESERVATIVE_SOLUTION', key: 'preserv', width: 24, requis: false, note: '95%_ETHANOL | 70%_ETHANOL | RNALATER | DRY | SILICA | LN2' },
  { header: 'BOX_PLATE_ID',         key: 'box',     width: 18, requis: false, note: 'Code container (BX_001 = boîte 81 tubes, P_001 = plaque 96 puits)' },
  { header: 'TUBE_OR_WELL_ID',      key: 'pos',     width: 16, requis: false, note: 'Position dans le container — ex : T001 ou A1. H12 réservé au témoin SOP' },
  // — Divers —
  { header: 'REMARKS',              key: 'notes',   width: 30, requis: false, note: 'Observations libres' },
];

// Listes de choix du modèle Excel (listes déroulantes).
//
// Seules les valeurs CANONIQUES sont proposées ; l'import accepte aussi des
// variantes (NP, P, Gorgé, CDC-LT…), d'où une alerte et non un blocage quand
// une valeur hors liste est saisie. Chaque valeur doit se résoudre par la table
// de l'import — vérifié par tests/unit/importTemplate.test.js, sans quoi la
// liste conduirait elle-même l'utilisateur vers une erreur.
// COLLECTION_METHOD est ajoutée à l'exécution, depuis le référentiel.
const LISTES_TEMPLATE = {
  OUTDOORS_INDOORS:      ['OUTDOORS', 'INDOORS'],
  SEX:                   ['FEMALE', 'MALE', 'UNKNOWN'],
  LIFESTAGE:             ['ADULT', 'LARVA', 'NYMPH', 'EGG'],
  BLOOD_MEAL:            ['N', 'G', 'Gr', 'SGr', 'NC'],
  PARITY:                ['Nullipare', 'Pare'],
  ORGANISM_PART:         ['WHOLE_ORGANISM', 'HEAD', 'THORAX', 'ABDOMEN'],
  PRESERVATIVE_SOLUTION: ['95%_ETHANOL', '70%_ETHANOL', 'RNALATER', 'DRY', 'SILICA', 'LN2'],
};

// Lignes couvertes par les listes : largement au-delà d'un fichier de terrain
// (quelques centaines de lignes), sans alourdir le modèle.
const LIGNES_AVEC_LISTES = 5000;

/**
 * Pose les listes déroulantes sur la feuille de données. Les valeurs vivent
 * dans une feuille masquée « Listes » : une liste écrite en dur dans la
 * validation est plafonnée à 255 caractères par Excel, ce que dépasse celle
 * des méthodes. Cette feuille n'a pas de colonne d'identifiant de piège,
 * l'import ne la prend donc pas pour une feuille GPS (cf. feuilleGps.js).
 */
function ajouterListesDeChoix(workbook, ws, cols, listes) {
  const feuille = workbook.addWorksheet('Listes', { state: 'hidden' });
  let n = 0;
  cols.forEach((col, i) => {
    const valeurs = listes[col.header];
    if (!valeurs?.length) return;
    n += 1;
    const lettreListe = feuille.getColumn(n).letter;
    feuille.getCell(1, n).value = col.header;
    valeurs.forEach((v, k) => { feuille.getCell(k + 2, n).value = v; });

    const lettre = ws.getColumn(i + 1).letter;
    ws.dataValidations.add(`${lettre}2:${lettre}${LIGNES_AVEC_LISTES}`, {
      type:             'list',
      allowBlank:       true,
      formulae:         [`Listes!$${lettreListe}$2:$${lettreListe}$${valeurs.length + 1}`],
      showErrorMessage: true,
      errorStyle:       'warning',
      errorTitle:       'Valeur hors liste',
      error:            `Valeur non prévue pour ${col.header} : l'import risque de refuser la ligne. Choisissez une valeur de la liste.`,
    });
  });
}

// GET /api/v1/import/template/moustiques
// Génère un fichier Excel prêt à remplir avec les colonnes attendues + exemples + notes.
const getTemplateMoustiques = async (req, res) => {
  const workbook = new ExcelJS.Workbook();
  workbook.creator  = 'SpécimenManager — Institut Pasteur Madagascar';
  workbook.created  = new Date();

  const ws = workbook.addWorksheet('Import Moustiques');

  // Codes de méthode réellement présents dans le référentiel : la note était
  // codée en dur et avait dérivé (elle proposait "GITES", absent de la base, et
  // répétait "HLC"). La dériver garantit qu'on ne documente que ce qui marche.
  // Repli statique si la base est indisponible : le template reste téléchargeable.
  //
  // Attention : un CODE du référentiel n'est pas forcément une VALEUR D'ENTRÉE
  // valide. L'import traduit la valeur du fichier via COLLECTION_METHOD avant de
  // chercher le code ; "AUTRE-METHODE" est un code réel mais aucune clé n'y mène,
  // donc le documenter enverrait l'utilisateur droit dans TYPE_METHODE_INTROUVABLE.
  // On inverse donc la table : pour chaque code présent en base, on retient la
  // clé la plus courte qui y mène. Un code sans clé n'est pas documenté.
  let methodesDispo = [];
  try {
    const types = await prisma.typeMethodeCollecte.findMany({
      where: { actif: true }, select: { code: true }, orderBy: { code: 'asc' },
    });
    methodesDispo = types
      .map(({ code }) => Object.keys(COLLECTION_METHOD)
        .filter(k => COLLECTION_METHOD[k] === code)
        .sort((a, b) => a.length - b.length || a.localeCompare(b))[0])
      .filter(Boolean);
  } catch {
    methodesDispo = [];
  }
  // Repli : la base est indisponible ou aucun code n'est documentable — le
  // template doit rester téléchargeable.
  const methodesTexte = methodesDispo.length
    ? methodesDispo.join(' | ')
    : 'CDC | BG | HLC | DRAGGING';

  const COLS = TEMPLATE_COLUMNS.map(c => ({
    ...c,
    note: c.header === 'COLLECTION_METHOD' ? `Au choix : ${methodesTexte}` : c.note,
  }));

  ws.columns = COLS.map(({ header, key, width }) => ({ header, key, width }));

  // ── En-tête coloré vert IPM ───────────────────────────────────
  const headerRow       = ws.getRow(1);
  headerRow.font        = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill        = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D9E75' } };
  headerRow.alignment   = { horizontal: 'center', vertical: 'middle' };
  headerRow.height      = 22;

  // Colonnes obligatoires en vert foncé : la distinction n'était visible nulle
  // part dans le fichier, seulement dans la barre latérale de l'application.
  COLS.forEach((col, i) => {
    if (col.requis) {
      headerRow.getCell(i + 1).fill = {
        type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF13704F' },
      };
    }
  });

  // ── Lignes d'exemples ─────────────────────────────────────────
  // Les codes de méthode des exemples sont pris dans le référentiel réel pour
  // qu'ils restent copiables tels quels (les acronymes à tiret "CDC-LT" sont
  // également acceptés — cf. normalizeKey).
  // Exemples : on privilégie les pièges les plus courants s'ils sont disponibles.
  const prefere = ['CDC', 'BG', 'HLC'].filter(m => methodesDispo.includes(m));
  const [m1, m2, m3] = [...prefere, ...methodesDispo, 'CDC', 'CDC', 'CDC'];
  const EXAMPLES = [
    { series: 'MPM-2024-0001', mission: 'OM-2024-001', projet: 'ARBO-MHG',
      lieu: 'Mahajanga | Boeny | Marovoay | Tsararano', w3w: 'TSA_001',
      lat: -16.1028, lon: 46.6394, alt: 26, date: '2024-03-15', method: m1,
      taxo: 'Anopheles gambiae', genre: 'Anopheles', espece: 'gambiae', intExt: 'OUTDOORS', heure: '19:00', nombre: 1, sex: 'FEMALE', stage: 'ADULT', blood: 'G', parite: 'Pare',
      organe: 'WHOLE_ORGANISM', preserv: '95%_ETHANOL', box: 'BX_001', pos: 'T001', notes: 'Femelle gorgée' },
    { series: 'MPM-2024-0002', mission: 'OM-2024-001', projet: 'ARBO-MHG',
      lieu: 'Mahajanga | Boeny | Marovoay | Tsararano', w3w: 'TSA_001',
      lat: -16.1028, lon: 46.6394, alt: 26, date: '2024-03-15', method: m2,
      taxo: 'Culex quinquefasciatus', genre: 'Culex', espece: 'quinquefasciatus', intExt: 'INDOORS', heure: '', nombre: 12, sex: 'FEMALE', stage: 'ADULT', blood: 'N', parite: 'Nullipare',
      organe: 'ABDOMEN', preserv: 'RNALATER', box: 'P_001', pos: '', notes: 'Lot réparti sur la plaque' },
    { series: 'MPM-2024-0003', mission: 'OM-2024-002', projet: 'ARBO-MHG',
      lieu: 'Analamanga | Antananarivo | Ambohidratrimo', w3w: 'AMB_005',
      lat: -18.8103, lon: 47.4528, alt: 1290, date: '2024-03-20', method: m3,
      taxo: 'Aedes sp.', genre: 'Aedes', espece: '', intExt: 'OUTDOORS', heure: '', nombre: 1, sex: 'MALE', stage: 'ADULT', blood: 'NC', parite: '',
      organe: 'WHOLE_ORGANISM', preserv: '70%_ETHANOL', box: '', pos: '', notes: 'Espèce non déterminée sur le terrain' },
  ];

  EXAMPLES.forEach((row, i) => {
    const wsRow = ws.addRow(row);
    wsRow.fill  = {
      type: 'pattern', pattern: 'solid',
      fgColor: { argb: i % 2 === 0 ? 'FFF0FFF8' : 'FFFFFFFF' },
    };
    wsRow.alignment = { horizontal: 'left' };
  });

  // ── Notes d'aide, en commentaire d'en-tête ────────────────────
  // Elles occupaient auparavant une LIGNE du tableau. L'import ne distingue pas
  // une ligne d'aide d'une ligne de données : le modèle officiel se validait
  // donc lui-même à 4 lignes pour 3 exemples, la ligne d'aide produisant des
  // erreurs absurdes ("Méthode « Au choix : … » introuvable"). En commentaire,
  // l'aide reste visible au survol sans exister pour le parseur.
  COLS.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    const aide = col.requis ? `${col.note}\n\n(colonne obligatoire)` : col.note;
    cell.note = {
      texts: [{ font: { size: 10, name: 'Calibri' }, text: aide }],
      margins: { insetmode: 'auto' },
    };
  });

  ws.views = [{ state: 'frozen', ySplit: 1 }];

  ajouterListesDeChoix(workbook, ws, COLS, {
    ...LISTES_TEMPLATE,
    COLLECTION_METHOD: methodesDispo.length ? methodesDispo : ['CDC', 'BG', 'HLC', 'DRAGGING'],
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="template_import_moustiques.xlsx"');
  await workbook.xlsx.write(res);
  res.end();
};

// ── Validation à sec (aucune écriture en base) ───────────────────
// POST /api/v1/import/moustiques/validate
// Lit le fichier, vérifie chaque ligne, renvoie un rapport sans importer.
//
// PERFORMANCE (revu le 2026-09-09) : cette route interrogeait la base 1 à 3 fois
// PAR LIGNE (unicité de l'identifiant terrain, container, positions occupées),
// sans le moindre cache — c'était le point chaud du module, plus lent que
// l'import lui-même sur un gros fichier. Tout est désormais préchargé ou mis en
// cache, sur le modèle de ce que faisait déjà importMoustiques.
//
// Le cœur de l'analyse est partagé avec le fichier des lignes à corriger
// (exporterLignesACorriger) : les deux routes rendent ainsi le même verdict.
// Renvoie { refus } si l'en-tête est inexploitable, sinon
// { rapport, collecteur, wb, ws, hMap }.
async function analyserFichier(req) {
  const wb = await chargerClasseurUtilisateur(req.file.buffer);
  const ws = premiereFeuille(wb);
  assertVolumeTraitable(ws);

  const hMap = buildHeaderMap(ws.getRow(1));
  const headerErreur = checkRequiredHeaders(hMap);
  if (headerErreur) return { refus: { error: headerErreur, colonnes: buildHeaderReport(ws.getRow(1)) } };
  const colonnes = buildHeaderReport(ws.getRow(1));

  const journal = nouveauJournal();
  const logs    = journal;
  // Lignes à problème, pour le fichier des lignes à corriger (cf.
  // utils/importLignesACorriger.js — pourquoi il n'est pas dérivé du journal).
  const collecteur = nouveauCollecteur();
  // Signalé dès l'aperçu : découvrir le blocage seulement après avoir cliqué
  // « Importer » ferait perdre le temps d'analyse du fichier entier.
  const precedent = await importAnterieur(empreinteFichier(req.file.buffer));
  // Exposé tel quel dans le rapport : l'écran l'annonce AVANT le clic sur
  // « Importer », avec la date, l'auteur et le recours éventuel.
  const dejaImporte = precedent ? decrireImportAnterieur(precedent) : null;
  if (dejaImporte) {
    logs.push({
      ligne: 0, idTerrain: null, niveau: 'erreur', code: 'FICHIER_DEJA_IMPORTE',
      raison: `Ce fichier a déjà été importé le ${dejaImporte.date.toISOString().slice(0, 10)} par ${dejaImporte.par}`
            + ` (${dejaImporte.importes ?? '?'} spécimen(s)) — l'import sera refusé.`,
    });
  }
  const taxoCache     = new Map();
  const methodeCache  = new Map();
  const projetCache   = new Map();
  const containerCache = new Map();   // code container -> { id, type } | null
  const positionsCache = new Map();   // containerId -> Map(position -> idTerrain)
  const seenIds       = new Set();
  const repetitions   = new Map(); // "mission|codeLocalité::idTerrain" -> { idTerrain, lignes } (hors 1re)
  const premiereLigne = new Map(); // idTerrain -> 1re ligne où il apparaît
  const lignesSansDate = [];
  const registreTubes  = nouveauRegistre();
  const counts        = { total: 0, valid: 0, erreurs: 0, avertissements: 0 };

  // Mêmes règles de cloisonnement qu'à l'import : sans ça l'aperçu annonçait
  // "tout valide" puis l'import refusait chaque ligne pour cause de périmètre.
  const accessibleProjetIds = await getAccessibleProjetIds(req.user?.id, req.user?.role);

  // Un seul parcours de la feuille (le repli sur le nom de projet de la 1re
  // ligne de données se faisait dans un `eachRow` séparé).
  const rows = [];
  let projetNomCandidat = null;
  ws.eachRow((row, rn) => {
    if (rn <= 1) return;
    if (projetNomCandidat === null) {
      projetNomCandidat = toString(cellValue(row, hMap, ...COL.projet)) ?? 'IMPORT_AUTO';
    }
    rows.push({ row, rn });
  });

  // ── Identifiants terrain déjà pris, PAR LOCALITÉ ────────────────
  // Même périmètre qu'à l'import : « ABC_001 » n'est un doublon que dans SA
  // localité (le terrain repart à 1 à chaque mission). L'aperçu doit rendre
  // exactement le même verdict, sinon il annonce des doublons que l'import
  // accepte — ou l'inverse.
  //
  // La localité est résolue en LECTURE SEULE : l'aperçu ne crée rien. Une
  // mission ou une localité encore inexistante ne peut contenir aucun spécimen,
  // donc aucun doublon possible — on renvoie alors un jeu vide.
  const localiteCache = new Map();   // "ordreMission|code" -> localiteId | null
  const idTerrainsParLocalite = new Map();

  const resoudreLocaliteId = async (ordreMission, code) => {
    if (!ordreMission) return null;
    const cle = `${ordreMission}|${code ?? ''}`;
    if (!localiteCache.has(cle)) {
      const mission = await prisma.mission.findUnique({
        where: { ordreMission }, select: { id: true },
      });
      let localiteId = null;
      if (mission) {
        const loc = code
          ? await prisma.localite.findFirst({ where: { missionId: mission.id, code }, select: { id: true } })
          : null;
        localiteId = loc?.id ?? null;
      }
      localiteCache.set(cle, localiteId);
    }
    return localiteCache.get(cle);
  };

  const idTerrainsDeLocalite = async (localiteId) => {
    if (localiteId == null) return new Set();
    if (!idTerrainsParLocalite.has(localiteId)) {
      const pris = await prisma.moustique.findMany({
        where: { localiteId, idTerrain: { not: null } }, select: { idTerrain: true },
      });
      idTerrainsParLocalite.set(localiteId, new Set(pris.map((r) => r.idTerrain)));
    }
    return idTerrainsParLocalite.get(localiteId);
  };

  for (const { row, rn } of rows) {
    counts.total++;
    const idTerrain    = toString(cellValue(row, hMap, ...COL.idTerrain));
    const ordreMission = toString(cellValue(row, hMap, ...COL.ordreMission));
    const sciName      = toString(cellValue(row, hMap, ...COL.nomScientifique));
    const { genus, species, qualificatif, conflit } = resolveTaxonInput({
      genus:          toString(cellValue(row, hMap, ...COL.genre)),
      species:        toString(cellValue(row, hMap, ...COL.espece)),
      scientificName: sciName,
    });
    const taxoLabel = sciName || [genus, species].filter(Boolean).join(' ') || '(vide)';
    let rowOk = true;

    const addLog = (niveau, code, raison) => {
      logs.push({ ligne: rn, idTerrain: idTerrain || `ligne_${rn}`, niveau, code, raison });
      collecteur.signaler(rn, niveau, code, raison);
      if (niveau === 'erreur') { counts.erreurs++; rowOk = false; }
      else if (niveau === 'avertissement') counts.avertissements++;
    };

    // Filet par ligne : l'aperçu ne doit jamais échouer en bloc à cause d'une
    // seule ligne pathologique — il est justement là pour les mettre au jour.
    try {

    // Même verdict que l'import, par la même fonction : l'aperçu annonce ce
    // que l'import fera, et un aperçu qui signalerait une erreur là où
    // l'import passe serait pire qu'inutile.
    const puitsTemoin = estPuitsTemoin(
      toString(cellValue(row, hMap, ...COL.container)),
      toString(cellValue(row, hMap, ...COL.position)),
      genus,
    );

    // 1. Champs obligatoires
    if (!ordreMission) addLog('erreur', 'MISSION_MANQUANTE', 'MISSION_ORDER_NUMBER manquant');
    if (puitsTemoin) {
      addLog('info', 'PUITS_TEMOIN',
        `Puits ${POSITION_TEMOIN} — témoin négatif du protocole, aucun spécimen attendu`);
    } else if (!genus) {
      addLog('erreur', 'TAXONOMIE_INTROUVABLE', 'Taxonomie manquante (ni SCIENTIFIC_NAME ni GENUS renseignés)');
    }

    // Même contrôle de gabarit qu'à l'import : un identifiant au-delà de 50
    // caractères sera tronqué, ce qui peut créer un doublon avec une autre ligne.
    if (idTerrain && idTerrain.length > LONGUEURS_MAX.idTerrain) {
      addLog('avertissement', 'VALEUR_TRONQUEE',
        `Identifiant terrain trop long (${idTerrain.length} caractères, maximum ${LONGUEURS_MAX.idTerrain}) — il sera tronqué à l'import`);
    }

    // 1b. Périmètre projet — même verdict que l'import (cf. findOrCreateProjet)
    if (accessibleProjetIds !== null) {
      const { nom: projetNomLigne, code } = projetIdentite(
        toString(cellValue(row, hMap, ...COL.projet)) ?? projetNomCandidat,
      );
      if (!projetCache.has(code)) {
        const projet = await prisma.projet.findUnique({ where: { code }, select: { id: true } })
          ?? await prisma.projet.findFirst({
            where: { nom: { equals: projetNomLigne, mode: 'insensitive' } },
            select: { id: true },
          });
        projetCache.set(code, !projet
          ? `Projet "${projetNomLigne}" inconnu — création réservée aux superviseurs. Demandez sa création, ou corrigez la colonne PROJET.`
          : !accessibleProjetIds.includes(projet.id)
            ? `Projet "${projetNomLigne}" hors de votre périmètre projet`
            : null);
      }
      const refus = projetCache.get(code);
      if (refus) addLog('erreur', 'ACCES_REFUSE', refus);
    }
    if (conflit) {
      addLog('avertissement', 'TAXO_SOURCES_DIVERGENTES',
        `Genre divergent entre colonnes : GENUS="${conflit.genreColonne}" vs SCIENTIFIC_NAME="${conflit.genreNomScientifique}" — la colonne GENUS fait foi`);
    }

    // 2. Taxonomie — via le même résolveur que l'import (resoudreTaxonomie),
    // pour que l'aperçu et l'import ne puissent plus rendre deux verdicts.
    if (genus) {
      const taxoKey = `${genus}_${species}_${qualificatif ?? ''}`;
      if (!taxoCache.has(taxoKey)) {
        taxoCache.set(taxoKey, await resoudreTaxonomie(prisma, genus, species, qualificatif));
      }
      const taxo = taxoCache.get(taxoKey);
      if (!taxo) {
        addLog('erreur', 'TAXONOMIE_INTROUVABLE', await messageTaxonomieIntrouvable(prisma, taxoLabel, genus, species));
      } else {
        for (const m of messagesResolutionTaxo(taxo, { taxoLabel, species, qualificatif })) {
          addLog(m.niveau, m.code, m.raison);
        }
      }
    }

    // 3. Doublon idTerrain — DANS LA LOCALITÉ
    // Les répétitions INTRA-fichier sont collectées ici et signalées une seule
    // fois par valeur en fin de parcours (cf. plus bas) : un tube répété 209
    // fois produisait 209 messages identiques, illisibles et inexploitables
    // pour corriger le fichier. Le doublon vis-à-vis de la BASE reste par ligne.
    //
    // Le périmètre est la localité, comme à l'import : deux localités peuvent
    // légitimement porter le même numéro de tube (le préfixe du SERIES est le
    // code de la localité, donc en pratique ils diffèrent — mais la règle doit
    // rester juste, pas seulement vraie par habitude).
    if (idTerrain) {
      const codeLocalite = normaliserCodeLocalite(toString(cellValue(row, hMap, ...COL.code3w)));
      const cleLocale    = `${ordreMission ?? ''}|${codeLocalite ?? ''}`;
      const cleUnicite   = `${cleLocale}::${idTerrain}`;

      if (seenIds.has(cleUnicite)) {
        if (!repetitions.has(cleUnicite)) repetitions.set(cleUnicite, { idTerrain, lignes: [] });
        repetitions.get(cleUnicite).lignes.push(rn);
        rowOk = false;
        counts.erreurs++;
      } else {
        seenIds.add(cleUnicite);
        premiereLigne.set(cleUnicite, rn);
        const localiteId = await resoudreLocaliteId(ordreMission, codeLocalite);
        const dejaPris   = await idTerrainsDeLocalite(localiteId);
        if (dejaPris.has(idTerrain)) {
          addLog('erreur', 'DOUBLON',
            `idTerrain "${idTerrain}" déjà utilisé dans cette localité`);
        }
      }
    }

    // 4. Type méthode (référentiel)
    const rawMethod = toString(cellValue(row, hMap, ...COL.methode));
    if (rawMethod) {
      const key = normalizeKey(rawMethod);
      if (!methodeCache.has(key)) {
        const methodCode   = COLLECTION_METHOD[key] ?? null;
        let typeMethode    = null;
        if (methodCode) {
          typeMethode = await prisma.typeMethodeCollecte.findUnique({
            where: { code: methodCode }, select: { id: true, nom: true },
          });
        }
        if (!typeMethode) {
          typeMethode = await prisma.typeMethodeCollecte.findFirst({
            where: { nom: { contains: rawMethod, mode: 'insensitive' }, actif: true },
            select: { id: true, nom: true },
          });
          if (typeMethode) methodeCache.set(key, { found: true, fuzzy: true, nom: typeMethode.nom });
          else             methodeCache.set(key, { found: false });
        } else {
          methodeCache.set(key, { found: true, fuzzy: false });
        }
      }
      const mc = methodeCache.get(key);
      if (!mc.found) {
        addLog('erreur', 'TYPE_METHODE_INTROUVABLE', `Méthode "${rawMethod}" introuvable dans le référentiel`);
      } else if (mc.fuzzy) {
        addLog('avertissement', 'METHODE_MATCHEE_FUZZY', `Méthode "${rawMethod}" trouvée par correspondance partielle → "${mc.nom}"`);
      }
    }

    // 5. Container : split PLAQUE ou position occupée
    const boxId    = toString(cellValue(row, hMap, ...COL.container));
    const position = toString(cellValue(row, hMap, ...COL.position));
    const rawNombre    = cellValue(row, hMap, ...COL.nombre);
    const parsedNombre = parseInt(rawNombre ?? 1);
    const nombre       = Number.isFinite(parsedNombre) && parsedNombre > 0 ? parsedNombre : 1;
    if (rawNombre != null && rawNombre !== '' && parsedNombre !== nombre) {
      addLog('avertissement', 'NOMBRE_INVALIDE', `Valeur NUMBER "${rawNombre}" invalide (≤ 0 ou non numérique) — sera ramené à 1`);
    }

    // 5a. Date et position du piège — mêmes contrôles qu'à l'import
    const dateLigne = toDate(cellValue(row, hMap, ...COL.dateCollecte));
    if (!dateLigne) lignesSansDate.push(rn);

    // Protocole tube : accumulé ici, analysé après la boucle. Le type de
    // container suit la règle déjà en place à l'import (préfixe P_ = plaque).
    enregistrerTube(registreTubes, {
      box: boxId, tube: position, estBoite: Boolean(boxId) && !/^P_/i.test(boxId),
      individus: nombre, rn,
      dims: {
        espece:   [genus, species].filter(Boolean).join(' ') || null,
        piege:    toString(cellValue(row, hMap, ...COL.piege)),
        sexe:     toString(cellValue(row, hMap, ...COL.sexe)),
        sang:     toString(cellValue(row, hMap, ...COL.repasSang)),
        localite: toString(cellValue(row, hMap, ...COL.code3w))
               ?? toString(cellValue(row, hMap, ...COL.nomLocalite)),
        date:     dateLigne ? dateLigne.toISOString().slice(0, 10) : null,
      },
    });
    const rawIntExt = normalizeKey(cellValue(row, hMap, ...COL.interieurExterieur));
    if (rawIntExt && !INTERIEUR_EXTERIEUR[rawIntExt]) {
      addLog('avertissement', 'POSITION_PIEGE_INVALIDE',
        `Valeur OUTDOORS_INDOORS "${rawIntExt}" non reconnue — position du piège sera laissée vide`);
    }

    // 5b. Parité — mêmes contrôles qu'à l'import (cf. importMoustiques)
    const rawParite = normalizeKey(cellValue(row, hMap, ...COL.parite));
    const parite    = PARITE[rawParite] ?? null;
    const rawHeure  = cellValue(row, hMap, ...COL.trancheHoraire);
    if (rawHeure != null && rawHeure !== '' && !parseTrancheHoraire(rawHeure)) {
      addLog('avertissement', 'TRANCHE_HORAIRE_INVALIDE',
        `Valeur TIME_OF_COLLECTION "${rawHeure instanceof Date ? rawHeure.toISOString().slice(11, 16) : rawHeure}" hors des créneaux d'une nuit (18h→06h) — créneau sera laissé vide`);
    }
    if (rawParite && !parite) {
      addLog('avertissement', 'PARITE_INVALIDE',
        `Valeur PARITY "${rawParite}" non reconnue — parité sera laissée vide (attendu : Nullipare/NP ou Pare/P)`);
    }
    if (parite && (SEX[normalizeKey(cellValue(row, hMap, ...COL.sexe))] ?? 'inconnu') !== 'F') {
      addLog('avertissement', 'PARITE_HORS_FEMELLE',
        `Parité "${parite}" renseignée sur un spécimen non femelle — la parité s'observe sur les ovaires`);
    }

    if (boxId) {
      // Container et positions occupées mis en cache : un fichier de 500 lignes
      // référence typiquement 2 à 5 containers, l'ancien code relançait pourtant
      // les mêmes requêtes 500 fois.
      if (!containerCache.has(boxId)) {
        const enBase = await prisma.container.findUnique({
          where: { code: boxId }, select: { id: true, type: true },
        });
        // Container absent : l'import le CRÉERA (cf. resolveContainer), en
        // déduisant son type du préfixe. L'aperçu l'ignorait complètement — il
        // annonçait donc « 1 ligne valide » là où l'import allait répartir 3
        // individus sur une plaque neuve, et ne voyait aucune collision de
        // position entre deux lignes du même fichier. On le simule ici avec la
        // même règle et un contenant vide, pour que l'aperçu dise ce que
        // l'import fera.
        containerCache.set(boxId, enBase ?? {
          id: `nouveau:${boxId}`,
          type: /^P_/i.test(boxId) ? 'PLAQUE' : 'BOITE',
          nouveau: true,
        });
      }
      const container = containerCache.get(boxId);

      if (container) {
        if (container.nouveau) {
          // Rien en base : le contenant est vide, on part d'une carte vierge
          // sans interroger la base.
          if (!positionsCache.has(container.id)) positionsCache.set(container.id, new Map());
        } else if (!positionsCache.has(container.id)) {
          const occupiedRows = await prisma.moustique.findMany({
            where: { containerId: container.id, position: { not: null } },
            select: { position: true, idTerrain: true },
          });
          positionsCache.set(container.id, new Map(occupiedRows.map((r) => [r.position, r.idTerrain])));
        }
        const occupiedMap = positionsCache.get(container.id);

        // PLAQUE + nombre > 1 → vérifier qu'il y a assez de positions libres
        if (container.type === 'PLAQUE' && nombre > 1) {
          const freePositions = freePlaquePositions(occupiedMap);

          if (freePositions.length < nombre) {
            addLog('erreur', 'POSITION_INSUFFISANTE',
              `Pas assez de positions libres dans "${boxId}" — ${freePositions.length} libre(s) pour ${nombre} individu(s) demandé(s)`);
          } else {
            const prises = freePositions.slice(0, nombre);
            addLog('info', 'SPLIT_PLAQUE',
              `Split prévu : ${nombre} individu(s) → positions ${prises.join(', ')} dans "${boxId}"`);
            // Réserve les positions pour les lignes suivantes du même fichier :
            // sans ça, deux splits sur la même plaque annonçaient les MÊMES
            // puits et l'aperçu passait alors que l'import aurait manqué de place.
            for (const p of prises) occupiedMap.set(p, idTerrain ?? `ligne_${rn}`);
          }
        } else if (position && position !== POSITION_TEMOIN) {
          // PLAQUE normale ou BOITE : vérifier position occupée
          if (occupiedMap.has(position)) {
            addLog('erreur', 'POSITION_OCCUPEE',
              `Position "${position}" déjà occupée dans "${boxId}" par ${occupiedMap.get(position) ?? '(sans idTerrain)'}`);
          } else {
            occupiedMap.set(position, idTerrain ?? `ligne_${rn}`);
          }
        }
      }
    }

    } catch (rowErr) {
      console.error(`[import/validate] Ligne ${rn} :`, rowErr?.code ?? '', rowErr?.message ?? rowErr);
      addLog('erreur', 'ERREUR_LIGNE', `Ligne non vérifiable : ${messageErreurBdd(rowErr, `validation ligne ${rn}`)}`);
    }

    if (rowOk) counts.valid++;
  }

  // ── Protocole de conservation en tube ──
  // Un avertissement par tube fautif, pas par ligne : c'est le tube qu'il faut
  // ré-étiqueter. Les lignes concernées sont de toute façon déjà rejetées par
  // l'unicité de l'identifiant terrain — ce message dit POURQUOI.
  // Ces messages sont GROUPÉS dans le journal (un par tube, un pour toutes les
  // dates vides, un par identifiant répété) ; le fichier des lignes à
  // corriger, lui, a besoin de chacune des lignes concernées.
  const signalerLignes = (lignes, niveau, code, raison) => {
    for (const n of lignes) collecteur.signaler(n, niveau, code, raison);
  };

  for (const t of tubesHorsProtocole(registreTubes)) {
    counts.avertissements++;
    logs.push({
      ligne: t.lignes[0], idTerrain: t.tube, niveau: 'avertissement',
      code: 'TUBE_HORS_PROTOCOLE',
      raison: `${t.raison} Lignes : ${compacterLignes(t.lignes)}.`,
    });
    signalerLignes(t.lignes, 'avertissement', 'TUBE_HORS_PROTOCOLE', t.raison);
  }

  if (lignesSansDate.length) {
    counts.avertissements++;
    logs.push({
      ligne: lignesSansDate[0], idTerrain: null, niveau: 'avertissement', code: 'DATE_MANQUANTE',
      raison: `DATE_OF_COLLECTION vide sur ${lignesSansDate.length} ligne(s) (${compacterLignes(lignesSansDate)}) — spécimens sans date, pièges sans durée d'exposition`,
    });
    signalerLignes(lignesSansDate, 'avertissement', 'DATE_MANQUANTE',
      'DATE_OF_COLLECTION vide — spécimen sans date, piège sans durée d\'exposition');
  }

  // ── Doublons intra-fichier, groupés par valeur ──
  // Un message par identifiant répété, avec les lignes concernées en plages :
  // c'est ce qui permet de corriger le fichier. Le détail ligne par ligne
  // produisait 209 messages identiques pour un seul tube.
  // La clé de regroupement porte la localité (cf. section 3) ; l'identifiant
  // affiché reste le SERIES seul, c'est lui que l'utilisateur doit corriger.
  let lignesDoublonnees = 0;
  for (const [cle, { idTerrain, lignes }] of [...repetitions].sort((a, b) => b[1].lignes.length - a[1].lignes.length)) {
    lignesDoublonnees += lignes.length;
    logs.push({
      ligne: premiereLigne.get(cle) ?? lignes[0],
      idTerrain,
      niveau: 'erreur',
      code: 'DOUBLON',
      raison: `"${idTerrain}" apparaît sur ${lignes.length + 1} lignes (${compacterLignes([premiereLigne.get(cle), ...lignes])}) — l'identifiant doit être unique dans sa localité`,
    });
    // Seules les répétitions sont refusées (la 1re occurrence passe) : ce sont
    // elles qu'il faut renuméroter.
    signalerLignes(lignes, 'erreur', 'DOUBLON',
      `"${idTerrain}" déjà utilisé ligne ${premiereLigne.get(cle) ?? '?'} du fichier, dans la même localité`);
  }

  // `resume` est tenu à la volée par le journal (exact même si le détail des
  // messages a été tronqué).
  const resume = journal.resume;
  // Le résumé compte des LIGNES en erreur, pas des messages : sans ça un
  // identifiant répété 209 fois n'aurait pesé que 1 dans le total.
  if (lignesDoublonnees) {
    resume.DOUBLON = (resume.DOUBLON ?? 0) - repetitions.size + lignesDoublonnees;
  }

  const rapport = {
    total:          counts.total,
    valid:          counts.valid,
    erreurs:        counts.erreurs,
    avertissements: counts.avertissements,
    resume,
    colonnes,
    logs: journal.finaliser(),
    logsTronques: journal.omis,
    // Lignes refusées : ce que contiendra le fichier « à corriger ».
    lignesACorriger: collecteur.lignesEnErreur().length,
    dejaImporte,
    peutForcer: peutForcerReimport(req.user),
  };
  return { rapport, collecteur, wb, ws, hMap };
}

const validateMoustiques = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { refus, rapport } = await analyserFichier(req);
  if (refus) return res.status(400).json(refus);
  return res.json(rapport);
};

// ── Fichier des lignes à corriger ────────────────────────────────
// POST /api/v1/import/moustiques/lignes-a-corriger
// Refait l'analyse du fichier déposé et renvoie un classeur réduit aux seules
// lignes refusées, cellules fautives surlignées et commentées, prêt à être
// corrigé dans Excel puis réimporté. Aucune écriture en base.
const exporterLignesACorriger = async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier fourni' });
  const { refus, collecteur, wb, ws, hMap } = await analyserFichier(req);
  if (refus) return res.status(400).json(refus);
  if (!collecteur.lignesEnErreur().length) {
    return res.status(404).json({ error: 'Aucune ligne refusée dans ce fichier : rien à corriger.' });
  }

  reduireAuxLignesACorriger(ws, hMap, collecteur);

  const nom = nomFichierACorriger(req.file.originalname);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  // filename* : le nom d'origine porte souvent des accents (« Récolte_Ankazobe »)
  // que l'en-tête `filename=` simple ne transporte pas.
  res.setHeader('Content-Disposition',
    `attachment; filename="${nom.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nom)}`);
  await wb.xlsx.write(res);
  res.end();
};

module.exports = {
  importMoustiques, validateMoustiques, getTemplateMoustiques, exporterLignesACorriger,
  TEMPLATE_COLUMNS, // exporté pour le test de cohérence avec FIELD_COLUMNS
  LISTES_TEMPLATE,  // idem : chaque valeur proposée doit être acceptée par l'import
  // Helpers purs exposés pour les tests unitaires : ils portent des règles de
  // conversion et de bornage que rien d'autre ne couvre (une date Excel mal
  // interprétée corrompt les données en silence, cf. toDate).
  __test__: { toDate, tronquer, nouveauJournal, parLots, compacterLignes, LONGUEURS_MAX, MAX_LOGS },
  // Briques réutilisées par l'import des tiques (services/importTiques.js) :
  // partagées plutôt que recopiées, pour que les deux imports gardent les
  // mêmes règles (dates Excel, cloisonnement des projets, garde anti-ré-import).
  __partage: {
    toDate, projetIdentite, findOrCreateProjet, empreinteFichier,
    decrireImportAnterieur, peutForcerReimport, nouveauJournal, messageErreurBdd,
    parLots, compacterLignes, haversineKm, ajouterListesDeChoix,
    TX_TIMEOUT_MS, TX_MAXWAIT_MS, MAX_OCTETS_FICHIER_A_CORRIGER, TAILLE_LOT_INSERT, TAILLE_LOT_IN,
  },
};
