// backend/src/services/importTiques.js
//
// Import Excel des tiques (2026-12-02).
//
// Format visé : les fichiers de suivi de collection de l'équipe, une ligne par
// TUBE de stock (« ID stock »), qui contient « Number in stock » tiques de même
// espèce, stade, sexe et gorgement, prélevées sur un hôte (« ID host »).
// Exemple de référence : Data_collection_in progess_19Aug2026.xlsx (AFRICAM).
//
// Ce que l'import crée, dans l'ordre de la hiérarchie du domaine :
//   Projet → Mission → Localité → Méthode (collecte sur hôte) → Hôte → Tique
//
// Différences de fond avec l'import des moustiques :
//   · pas d'ordre de mission dans ces fichiers : UNE MISSION PAR CAMPAGNE,
//     déduite des dates (même projet, même région, dates à moins de
//     ECART_CAMPAGNE_JOURS les unes des autres) ;
//   · la localité est le fokontany (dans sa commune) ;
//   · une méthode « Collecte sur hôte » (PRISE-HOTE) par localité et par jour ;
//   · l'espèce de l'hôte est rarement dans le fichier : l'hôte est alors créé
//     sous « Hôte non identifié », à préciser ensuite depuis sa fiche.
//
// Une seule analyse sert à l'aperçu ET à l'import (cf. l'historique de l'import
// moustiques, où deux copies divergentes ont plusieurs fois annoncé « valide »
// à l'aperçu une ligne que l'import refusait ensuite).

const prisma = require('../config/prisma');
const { normalizeKey, parseScientificName, normalizeCellValue } = require('../utils/importMappings');
const { getAccessibleProjetIds } = require('../utils/access');
const { buildAuditData, notifierActivite, ACTIONS } = require('../utils/audit');
const { chargerClasseurUtilisateur, premiereFeuille, assertVolumeTraitable } = require('../utils/excelGuards');
const { nouveauCollecteur, COL_LIGNE, COL_PROBLEMES } = require('../utils/importLignesACorriger');
const AppError = require('../utils/AppError');
const { datePoseDe } = require('../utils/nuitPiege');
const { premieresDeterminations } = require('../utils/determinations');
const {
  toDate, projetIdentite, findOrCreateProjet, empreinteFichier,
  decrireImportAnterieur, peutForcerReimport, nouveauJournal, messageErreurBdd,
  parLots, compacterLignes,
  TX_TIMEOUT_MS, TX_MAXWAIT_MS, TAILLE_LOT_INSERT, TAILLE_LOT_IN,
} = require('../controllers/import.controller').__partage;

const ENTITE_AUDIT = 'ImportTiques';
const TYPE_TAXO    = 'tique';
const CODE_METHODE = 'PRISE-HOTE';

/** Nom du nœud de taxonomie d'hôte utilisé quand l'espèce n'est pas fournie. */
const HOTE_NON_IDENTIFIE = 'Hôte non identifié';

/** Deux collectes à plus de 20 jours d'écart, dans une même région, sont deux campagnes. */
const ECART_CAMPAGNE_JOURS = 20;

/** Une même valeur de coordonnée sur au moins ce nombre de lieux différents est suspecte. */
const SEUIL_COORD_REPETEE = 3;

/** Emprise de Madagascar, avec une marge pour les îles côtières. */
const BORNES_MADAGASCAR = { latMin: -26, latMax: -11.5, lonMin: 43, lonMax: 50.7 };

const CAPACITE_BOITE = 81;

// ── Colonnes reconnues ──────────────────────────────────────────────
// `cle` : nom interne ; `alias` : en-têtes acceptés, comparés après
// normalisation (majuscules, sans accents, espaces et tirets → « _ »).
// Le premier alias est le nom canonique, celui du modèle Excel.
const COLONNES = [
  { cle: 'projet',      requis: true, alias: ['PROJET', 'PROJECT'] },
  { cle: 'mission',     alias: ['MISSION_ORDER_NUMBER', 'MISSION', 'ORDRE_MISSION'] },
  { cle: 'date',        requis: true, alias: ['DATE_OF_COLLECTION', 'DATE_OD_COLLECT', 'DATE_OF_COLLECT', 'COLLECTION_DATE', 'DATE_COLLECTE', 'DATE_DE_COLLECTE', 'DATE'] },
  { cle: 'region',      alias: ['REGION'] },
  { cle: 'district',    alias: ['DISTRICT'] },
  { cle: 'commune',     alias: ['COMMUNE'] },
  { cle: 'fokontany',   requis: true, alias: ['FOKONTANY', 'VILLAGE', 'LOCALITE'] },
  { cle: 'longitude',   alias: ['LONGITUDE', 'DECIMAL_LONGITUDE', 'LONG', 'LON'] },
  { cle: 'latitude',    alias: ['LATITUDE', 'DECIMAL_LATITUDE', 'LAT'] },
  { cle: 'altitude',    alias: ['ALTITUDE', 'ELEVATION', 'ALT'] },
  { cle: 'hote',        alias: ['ID_HOST', 'HOST_ID', 'ID_HOTE', 'HOTE', 'HOST'] },
  { cle: 'especeHote',  alias: ['HOST_SPECIES', 'ESPECE_HOTE', 'HOST_TAXON'] },
  { cle: 'idTerrain',   requis: true, alias: ['ID_STOCK', 'STOCK_ID', 'SERIES', 'ID_TUBE', 'TUBE_ID'] },
  { cle: 'boite',       alias: ['BOX_NUMBER', 'BOX', 'BOITE', 'BOX_PLATE_ID', 'NUMERO_BOITE'] },
  { cle: 'position',    alias: ['POSITION', 'TUBE_OR_WELL_ID', 'POSITION_IN_BOX'] },
  { cle: 'nombre',      alias: ['NUMBER_IN_STOCK', 'NUMBER', 'NOMBRE', 'COUNT'] },
  { cle: 'espece',      requis: true, alias: ['TICK_SPECIES', 'SCIENTIFIC_NAME', 'SPECIES', 'ESPECE', 'TAXON'] },
  { cle: 'stade',       alias: ['TICK_STASE', 'TICK_STAGE', 'STAGE', 'STASE', 'LIFESTAGE', 'STADE'] },
  { cle: 'sexe',        alias: ['TICK_SEX', 'SEX', 'SEXE'] },
  { cle: 'gorgement',   alias: ['BLOOD_FEEDING', 'ENGORGEMENT', 'GORGEMENT', 'BLOOD_MEAL'] },
  { cle: 'partieCorps', alias: ['ATTACHMENT_SITE', 'HOST_BODY_PART', 'BODY_PART', 'PARTIE_CORPS'] },
  { cle: 'statut',      alias: ['STATUS_IN_THE_COLLECTION', 'STATUS', 'STATUT'] },
  { cle: 'notes',       alias: ['COMMENT', 'COMMENTS', 'REMARKS', 'NOTES', 'COMMENTAIRE'] },
];

/** En-tête normalisé : « Date od collect » → DATE_OD_COLLECT, « Région » → REGION. */
function normaliserEntete(brut) {
  return String(brut ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .trim().toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const ALIAS_VERS_CLE = new Map();
for (const c of COLONNES) for (const a of c.alias) ALIAS_VERS_CLE.set(normaliserEntete(a), c.cle);

/**
 * Lit la ligne d'en-tête. Renvoie la position de chaque colonne reconnue, le
 * rapport affiché à l'écran (même forme que l'import moustiques), et les
 * colonnes techniques du fichier « à corriger » s'il s'agit d'un 2e passage.
 */
function lireEntete(ws) {
  const position = {};          // cle -> n° de colonne
  const hMap = {};              // pour reduireAuxLignesACorriger (LIGNE_ORIGINE, PROBLEMES)
  const reconnues = [];
  const ignorees = [];
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    const source = String(normalizeCellValue(cell.value) ?? '').trim();
    if (!source) return;
    const norme = normaliserEntete(source);
    if (norme === COL_LIGNE || norme === COL_PROBLEMES) { hMap[norme] = col; return; }
    const cle = ALIAS_VERS_CLE.get(norme);
    if (!cle || position[cle] !== undefined) { ignorees.push(source); return; }
    position[cle] = col;
    reconnues.push({ source, cible: COLONNES.find((c) => c.cle === cle).alias[0] });
  });
  const manquantes = COLONNES.filter((c) => c.requis && position[c.cle] === undefined).map((c) => c.alias[0]);
  return { position, hMap, colonnes: { reconnues, ignorees }, manquantes };
}

// ── Nettoyage des valeurs ───────────────────────────────────────────

const VIDES = new Set(['', 'NA', 'N/A', 'N_A', 'ND', 'NAN', 'NULL', '-', '--', '?']);

/** Texte nettoyé : espaces en trop retirés, « NA » et assimilés → null. */
function texte(v) {
  const n = normalizeCellValue(v);
  if (n === null || n === undefined) return null;
  if (n instanceof Date) return n.toISOString().slice(0, 10);
  const s = String(n).replace(/\s+/g, ' ').trim();
  return VIDES.has(s.toUpperCase()) ? null : s;
}

/**
 * Nombre décimal depuis une cellule numérique OU texte (« -20,31 » accepté).
 * @returns {{ valeur: number|null, invalide: boolean }}
 */
function decimal(v) {
  const n = normalizeCellValue(v);
  if (typeof n === 'number') return { valeur: Number.isFinite(n) ? n : null, invalide: !Number.isFinite(n) };
  const s = texte(n);
  if (s === null) return { valeur: null, invalide: false };
  const x = Number(s.replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(x) ? { valeur: x, invalide: false } : { valeur: null, invalide: true };
}

/** Identifiant de tube : « TAR  96 bis » → « TAR 96 BIS ». */
const normaliserIdTube = (s) => (s ? s.replace(/\s+/g, ' ').trim().toUpperCase() : null);

/** Code stable d'un libellé : « Belo sur Tsiribihina » → BELO_SUR_TSIRIBIHINA. */
const slug = (s) => normaliserEntete(s);

const STADES = {
  A: 'A', ADULT: 'A', ADULTS: 'A', ADULTE: 'A', ADULTES: 'A',
  N: 'N', NYMPH: 'N', NYMPHS: 'N', NYMPHE: 'N', NYMPHES: 'N', NYMPHAE: 'N',
  L: 'L', LARVA: 'L', LARVAE: 'L', LARVE: 'L', LARVES: 'L',
};
const SEXES = {
  M: 'M', MALE: 'M', MALES: 'M', MALE_: 'M',
  F: 'F', FEMALE: 'F', FEMALES: 'F', FEMELLE: 'F', FEMELLES: 'F',
  U: 'inconnu', UNKNOWN: 'inconnu', INCONNU: 'inconnu', I: 'inconnu',
};
const GORGEMENTS = {
  G: 'G', ENGORGED: 'G', ENGORGE: 'G', GORGE: 'G', FED: 'G', YES: 'G', OUI: 'G', Y: 'G',
  PG: 'PG', PARTIALLY_ENGORGED: 'PG', PARTIALLY_FED: 'PG', SEMI_ENGORGED: 'PG', PARTIELLEMENT_GORGE: 'PG', PARTIELLEMENT_GORGEE: 'PG',
  N: 'N', NON_ENGORGED: 'N', NOT_ENGORGED: 'N', UNENGORGED: 'N', UNFED: 'N', NON_GORGE: 'N', NO: 'N', NON: 'N',
};
const STATUTS = {
  WHOLE_BODY: 'Corps entier', CORPS_ENTIER: 'Corps entier', WHOLE: 'Corps entier',
  RNA: 'ARN extrait', ARN: 'ARN extrait', DNA: 'ADN extrait', ADN: 'ADN extrait',
};
const cleValeur = (s) => normaliserEntete(s);

// Colonnes à surligner dans le fichier « à corriger », par code de problème.
const CHAMPS_PAR_CODE = {
  PROJET_MANQUANT: ['projet'], PROJET_INACCESSIBLE: ['projet'],
  DATE_MANQUANTE: ['date'], DATE_INVALIDE: ['date'],
  FOKONTANY_MANQUANT: ['fokontany'],
  ID_MANQUANT: ['idTerrain'], DOUBLON: ['idTerrain'], DEJA_EN_BASE: ['idTerrain'],
  ESPECE_MANQUANTE: ['espece'], TAXONOMIE_INTROUVABLE: ['espece'], ESPECE_AU_GENRE: ['espece'],
  STADE_INCONNU: ['stade'], SEXE_INCONNU: ['sexe'], GORGEMENT_INCONNU: ['gorgement'],
  SEXE_ADULTE_MANQUANT: ['sexe', 'stade'], SEXE_IMMATURE: ['sexe', 'stade'], MALE_GORGE: ['sexe', 'gorgement'],
  NOMBRE_INVALIDE: ['nombre'],
  COORD_INVALIDE: ['latitude', 'longitude'], COORD_HORS_MADAGASCAR: ['latitude', 'longitude'],
  COORD_INVERSEES: ['latitude', 'longitude'], COORD_INCOMPLETE: ['latitude', 'longitude'],
  LONGITUDE_SUSPECTE: ['longitude'], LATITUDE_SUSPECTE: ['latitude'],
  ALTITUDE_INVALIDE: ['altitude'], ALTITUDE_SUSPECTE: ['altitude'],
  HOTE_MANQUANT: ['hote'], HOTE_INCOHERENT: ['hote', 'date', 'fokontany'],
  HOTE_AUTRE_PROJET: ['hote'], ESPECE_HOTE_INTROUVABLE: ['especeHote'],
  BOITE_AUTRE_PROJET: ['boite'], MISSION_AUTRE_PROJET: ['mission'],
  STATUT_INCONNU: ['statut'],
};

// ── Résolutions en base (lecture seule, avec cache) ───────────────────

/**
 * Espèce de tique : parent direct = genre, ou sous-genre sous ce genre.
 * Le dictionnaire contient des doublons (ex. microplus sous Rhipicephalus ET
 * sous le sous-genre Boophilus) : on prend en priorité le rattachement DIRECT
 * au genre, pour que deux imports du même fichier choisissent la même entrée.
 */
async function resoudreTaxo(cache, nomBrut) {
  const { genus, species } = parseScientificName(nomBrut);
  const cle = `${genus ?? ''}|${species ?? ''}`.toLowerCase();
  if (cache.has(cle)) return cache.get(cle);

  const typeOk = [{ type: TYPE_TAXO }, { type: null }];
  let res = null;
  if (genus && species) {
    const candidats = await prisma.taxonomieSpecimen.findMany({
      where: {
        niveau: 'espece', actif: true,
        nom: { equals: species, mode: 'insensitive' },
        AND: [
          { OR: typeOk },
          { OR: [
            { parent: { niveau: 'genre', nom: { equals: genus, mode: 'insensitive' } } },
            { parent: { niveau: 'sous_genre', parent: { niveau: 'genre', nom: { equals: genus, mode: 'insensitive' } } } },
          ] },
        ],
      },
      select: { id: true, niveau: true, parent: { select: { niveau: true } } },
      orderBy: { id: 'asc' },
    });
    const direct = candidats.find((c) => c.parent?.niveau === 'genre') ?? candidats[0];
    if (direct) res = { id: direct.id, niveau: 'espece', genus, species };
  }
  if (!res && genus) {
    const g = await prisma.taxonomieSpecimen.findFirst({
      where: { niveau: 'genre', actif: true, nom: { equals: genus, mode: 'insensitive' }, OR: typeOk },
      select: { id: true },
    });
    if (g) res = { id: g.id, niveau: 'genre', genus, species };
  }
  if (!res && genus) {
    const autre = await prisma.taxonomieSpecimen.findFirst({
      where: { niveau: 'genre', actif: true, nom: { equals: genus, mode: 'insensitive' }, type: { notIn: [TYPE_TAXO] } },
      select: { type: true },
    });
    res = { id: null, genus, species, autreType: autre?.type ?? null };
  }
  cache.set(cle, res);
  return res;
}

/** Espèce d'hôte fournie : cherchée par nom latin (espèce ou genre) ou nom commun. */
async function resoudreTaxoHote(cache, nomBrut) {
  const cle = nomBrut.toLowerCase();
  if (cache.has(cle)) return cache.get(cle);
  const { genus, species } = parseScientificName(nomBrut);
  let res = null;
  if (genus && species) {
    res = await prisma.taxonomieHote.findFirst({
      where: { niveau: 'espece', actif: true, nom: { equals: species, mode: 'insensitive' },
               parent: { nom: { equals: genus, mode: 'insensitive' } } },
      select: { id: true },
    });
  }
  res ??= await prisma.taxonomieHote.findFirst({
    where: { actif: true, OR: [
      { nom: { equals: nomBrut, mode: 'insensitive' } },
      { nomCommun: { equals: nomBrut, mode: 'insensitive' } },
    ] },
    select: { id: true },
  });
  cache.set(cle, res?.id ?? null);
  return res?.id ?? null;
}

/** Dernier import du même fichier ayant réellement créé des tiques. */
async function importAnterieur(empreinte) {
  const entrees = await prisma.auditLog.findMany({
    where:   { entity: ENTITE_AUDIT, newValues: { path: ['empreinte'], equals: empreinte } },
    orderBy: { createdAt: 'asc' },
    take:    20,
    select:  { createdAt: true, newValues: true, user: { select: { nom: true, prenom: true } } },
  });
  return entrees.find((e) => Number(e.newValues?.importes ?? 0) > 0) ?? null;
}

// ── Campagnes ─────────────────────────────────────────────────────────

/** Date en « AAAA-MM-JJ » (UTC). */
const jour = (d) => d.toISOString().slice(0, 10);

/**
 * Regroupe les lignes en campagnes : par projet et région, une nouvelle
 * campagne commence dès qu'un écart de plus de ECART_CAMPAGNE_JOURS sépare
 * deux dates consécutives. Pur : testé à part.
 *
 * @param {Array<{rn, projetCode, region, date}>} lignes
 * @returns {Map<number, {ordreMission, debut, fin, projetCode, region}>} rn → campagne
 */
function regrouperCampagnes(lignes) {
  const parZone = new Map();
  for (const l of lignes) {
    const cle = `${l.projetCode}|${l.region ?? ''}`;
    if (!parZone.has(cle)) parZone.set(cle, []);
    parZone.get(cle).push(l);
  }
  const resultat = new Map();
  for (const groupe of parZone.values()) {
    groupe.sort((a, b) => a.date - b.date);
    let courante = null;
    for (const l of groupe) {
      const ecart = courante ? (l.date - courante.fin) / 86_400_000 : Infinity;
      if (ecart > ECART_CAMPAGNE_JOURS) {
        const mois = jour(l.date).slice(0, 7);
        const zone = l.region ? `-${slug(l.region)}` : '';
        courante = {
          ordreMission: `${l.projetCode}${zone}-${mois}`.slice(0, 50),
          debut: l.date, fin: l.date, projetCode: l.projetCode, region: l.region,
        };
      }
      courante.fin = l.date;
      resultat.set(l.rn, courante);
    }
  }
  return resultat;
}

// ── Analyse ───────────────────────────────────────────────────────────

/**
 * Analyse complète du fichier, SANS écriture. Le résultat sert tel quel à
 * l'aperçu (rapport), au fichier des lignes à corriger (collecteur) et à
 * l'import (plan).
 */
async function analyser(req) {
  const wb = await chargerClasseurUtilisateur(req.file.buffer);
  const ws = premiereFeuille(wb);
  assertVolumeTraitable(ws);

  const entete = lireEntete(ws);
  if (entete.manquantes.length) {
    return { refus: {
      error: `Colonne(s) obligatoire(s) manquante(s) : ${entete.manquantes.join(', ')}. `
           + 'Utilisez le modèle Excel des tiques, ou renommez la colonne correspondante.',
      colonnes: entete.colonnes,
    } };
  }
  const { position } = entete;
  const lire = (row, cle) => (position[cle] ? row.getCell(position[cle]).value : null);

  const journal = nouveauJournal();
  const collecteur = nouveauCollecteur();
  const parLigne = new Map(); // rn -> { erreur: bool }
  const signaler = (rn, niveau, code, raison, idTerrain = null) => {
    journal.push({ ligne: rn, idTerrain, niveau, code, raison });
    collecteur.signaler(rn, niveau, code, raison);
    if (!parLigne.has(rn)) parLigne.set(rn, { erreur: false });
    if (niveau === 'erreur') parLigne.get(rn).erreur = true;
  };
  // Un même problème sur beaucoup de lignes : un seul message au rapport,
  // mais chaque ligne marquée dans le fichier à corriger.
  const signalerGroupe = (lignes, niveau, code, raison) => {
    journal.push({ ligne: lignes[0], idTerrain: null, niveau, code,
      raison: `${raison} — ${lignes.length} ligne(s) : ${compacterLignes(lignes)}` });
    // Le résumé compte des LIGNES, comme l'import moustiques : un message
    // groupé sur 99 lignes doit peser 99, pas 1.
    if (niveau === 'erreur') journal.resume[code] += lignes.length - 1;
    for (const rn of lignes) {
      collecteur.signaler(rn, niveau, code, raison);
      if (!parLigne.has(rn)) parLigne.set(rn, { erreur: false });
      if (niveau === 'erreur') parLigne.get(rn).erreur = true;
    }
  };

  const precedent = await importAnterieur(empreinteFichier(req.file.buffer));
  const dejaImporte = precedent ? decrireImportAnterieur(precedent) : null;
  if (dejaImporte) {
    journal.push({ ligne: 0, idTerrain: null, niveau: 'erreur', code: 'FICHIER_DEJA_IMPORTE',
      raison: `Ce fichier a déjà été importé le ${jour(dejaImporte.date)} par ${dejaImporte.par}`
            + ` (${dejaImporte.importes ?? '?'} tube(s)) — l'import sera refusé.` });
  }

  // ── 1. Lecture et nettoyage, ligne par ligne ──
  const lignes = [];
  ws.eachRow((row, rn) => {
    if (rn === 1) return;
    const brut = {};
    for (const c of COLONNES) brut[c.cle] = lire(row, c.cle);
    if (Object.values(brut).every((v) => texte(v) === null)) return; // ligne vide

    const l = { rn };
    l.idTerrain = normaliserIdTube(texte(brut.idTerrain));
    const id = l.idTerrain;
    l.projetNom = texte(brut.projet);
    l.missionFichier = texte(brut.mission);
    l.region = texte(brut.region);
    l.district = texte(brut.district);
    l.commune = texte(brut.commune);
    l.fokontany = texte(brut.fokontany);
    l.hote = texte(brut.hote);
    l.especeHote = texte(brut.especeHote);
    l.espece = texte(brut.espece);
    l.partieCorps = texte(brut.partieCorps)?.slice(0, 100) ?? null;
    l.position = texte(brut.position)?.toUpperCase().slice(0, 10) ?? null;
    l.notesFichier = texte(brut.notes);

    if (!l.idTerrain) signaler(rn, 'erreur', 'ID_MANQUANT', 'Identifiant du tube (ID stock) manquant');
    else if (l.idTerrain.length > 50) { l.idTerrain = l.idTerrain.slice(0, 50); signaler(rn, 'avertissement', 'VALEUR_TRONQUEE', 'Identifiant du tube tronqué à 50 caractères', id); }
    if (!l.projetNom) signaler(rn, 'erreur', 'PROJET_MANQUANT', 'Projet manquant', id);
    if (!l.fokontany) signaler(rn, 'erreur', 'FOKONTANY_MANQUANT', 'Fokontany manquant : la tique ne peut pas être rattachée à un lieu', id);

    // Date
    const dateBrute = normalizeCellValue(brut.date);
    l.date = toDate(dateBrute);
    if (!l.date) {
      if (texte(dateBrute) === null) signaler(rn, 'erreur', 'DATE_MANQUANTE', 'Date de collecte manquante : elle détermine la campagne (mission)', id);
      else signaler(rn, 'erreur', 'DATE_INVALIDE', `Date de collecte illisible : « ${texte(dateBrute)} »`, id);
    } else {
      l.date = new Date(Date.UTC(l.date.getUTCFullYear(), l.date.getUTCMonth(), l.date.getUTCDate()));
    }

    // Espèce
    if (!l.espece) signaler(rn, 'erreur', 'ESPECE_MANQUANTE', 'Espèce de tique manquante', id);

    // Nombre
    const nb = decimal(brut.nombre);
    if (nb.valeur === null && !nb.invalide) l.nombre = 1;
    else if (nb.invalide || !Number.isInteger(nb.valeur) || nb.valeur < 1) {
      signaler(rn, 'erreur', 'NOMBRE_INVALIDE', `Nombre de tiques invalide : « ${texte(brut.nombre)} » (entier ≥ 1 attendu)`, id);
    } else l.nombre = nb.valeur;

    // Stade, sexe, gorgement
    const stadeBrut = texte(brut.stade);
    l.stade = stadeBrut ? (STADES[cleValeur(stadeBrut)] ?? null) : null;
    if (stadeBrut && !l.stade) signaler(rn, 'avertissement', 'STADE_INCONNU', `Stade « ${stadeBrut} » non reconnu (Adult, Nymph, Larvae attendus) — laissé vide`, id);

    const sexeBrut = texte(brut.sexe);
    l.sexe = sexeBrut ? (SEXES[cleValeur(sexeBrut)] ?? null) : 'inconnu';
    if (!l.sexe) { signaler(rn, 'avertissement', 'SEXE_INCONNU', `Sexe « ${sexeBrut} » non reconnu (M, F ou NA attendus) — enregistré « inconnu »`, id); l.sexe = 'inconnu'; }
    if (l.stade === 'A' && l.sexe === 'inconnu') {
      signaler(rn, 'avertissement', 'SEXE_ADULTE_MANQUANT', 'Adulte sans sexe renseigné', id);
    }
    if ((l.stade === 'N' || l.stade === 'L') && l.sexe !== 'inconnu') {
      // Même règle que la saisie manuelle : le sexe d'une nymphe ou d'une larve
      // n'est pas déterminable.
      signaler(rn, 'avertissement', 'SEXE_IMMATURE', `Sexe « ${l.sexe} » sur un stade immature — enregistré « inconnu »`, id);
      l.sexe = 'inconnu';
    }

    const gorgeBrut = texte(brut.gorgement);
    l.gorge = gorgeBrut ? (GORGEMENTS[cleValeur(gorgeBrut)] ?? null) : 'NC';
    if (!l.gorge) { signaler(rn, 'avertissement', 'GORGEMENT_INCONNU', `Gorgement « ${gorgeBrut} » non reconnu (Engorged / Non-engorged attendus) — enregistré « non collecté »`, id); l.gorge = 'NC'; }
    if (l.gorge === 'G' && l.sexe === 'M' && l.stade === 'A') {
      signaler(rn, 'avertissement', 'MALE_GORGE', 'Mâle adulte noté gorgé : à vérifier (un mâle prend au plus un petit repas, il ne gonfle pas comme une femelle)', id);
    }

    // Statut en collection (corps entier / ARN…) : conservé dans les notes
    // en attendant un champ dédié.
    const statutBrut = texte(brut.statut);
    l.statut = statutBrut ? (STATUTS[cleValeur(statutBrut)] ?? statutBrut) : null;
    if (statutBrut && !STATUTS[cleValeur(statutBrut)]) {
      signaler(rn, 'avertissement', 'STATUT_INCONNU', `Statut « ${statutBrut} » non reconnu — conservé tel quel dans les notes`, id);
    }

    // Coordonnées
    const lat = decimal(brut.latitude);
    const lon = decimal(brut.longitude);
    l.lat = lat.valeur; l.lon = lon.valeur;
    if (lat.invalide || lon.invalide) {
      signaler(rn, 'avertissement', 'COORD_INVALIDE', `Coordonnées illisibles (lat « ${texte(brut.latitude)} », lon « ${texte(brut.longitude)} ») — ignorées`, id);
      l.lat = null; l.lon = null;
    } else if ((l.lat === null) !== (l.lon === null)) {
      signaler(rn, 'avertissement', 'COORD_INCOMPLETE', 'Une seule des deux coordonnées est renseignée — ignorées', id);
      l.lat = null; l.lon = null;
    } else if (l.lat !== null) {
      const B = BORNES_MADAGASCAR;
      const dansMada = (la, lo) => la >= B.latMin && la <= B.latMax && lo >= B.lonMin && lo <= B.lonMax;
      if (!dansMada(l.lat, l.lon)) {
        if (dansMada(l.lon, l.lat)) {
          signaler(rn, 'avertissement', 'COORD_INVERSEES', 'Latitude et longitude inversées — remises dans le bon ordre', id);
          [l.lat, l.lon] = [l.lon, l.lat];
        } else {
          signaler(rn, 'avertissement', 'COORD_HORS_MADAGASCAR', `Point (${l.lat}, ${l.lon}) hors de Madagascar — coordonnées ignorées`, id);
          l.lat = null; l.lon = null;
        }
      }
    }
    const alt = decimal(brut.altitude);
    l.altitude = alt.valeur === null ? null : Math.round(alt.valeur * 10) / 10;
    if (alt.invalide) signaler(rn, 'avertissement', 'ALTITUDE_INVALIDE', `Altitude illisible : « ${texte(brut.altitude)} » — ignorée`, id);
    else if (l.altitude !== null && (l.altitude < -10 || l.altitude > 2900)) {
      signaler(rn, 'avertissement', 'ALTITUDE_SUSPECTE', `Altitude ${l.altitude} m improbable à Madagascar — ignorée`, id);
      l.altitude = null;
    }

    if (!l.hote) signaler(rn, 'avertissement', 'HOTE_MANQUANT', 'Identifiant de l\'hôte manquant — tique enregistrée sans hôte', id);
    lignes.push(l);
  });

  // ── 2. Contrôles qui portent sur plusieurs lignes ──

  // 2a. Coordonnée identique sur des lieux différents : typiquement une
  //     cellule recopiée vers le bas dans Excel (constaté sur le fichier
  //     AFRICAM : une longitude partagée par 13 fokontany).
  for (const [axe, code, autre] of [['lon', 'LONGITUDE_SUSPECTE', 'lat'], ['lat', 'LATITUDE_SUSPECTE', 'lon']]) {
    const parValeur = new Map();
    for (const l of lignes) {
      if (l[axe] === null || !l.fokontany) continue;
      if (!parValeur.has(l[axe])) parValeur.set(l[axe], { lieux: new Set(), autres: new Set(), lignes: [] });
      const g = parValeur.get(l[axe]);
      g.lieux.add(`${l.commune ?? ''}|${l.fokontany}`.toLowerCase());
      g.autres.add(l[autre]);
      g.lignes.push(l);
    }
    for (const [valeur, g] of parValeur) {
      if (g.lieux.size < SEUIL_COORD_REPETEE || g.autres.size < SEUIL_COORD_REPETEE) continue;
      signalerGroupe(g.lignes.map((l) => l.rn), 'avertissement', code,
        `${axe === 'lon' ? 'Longitude' : 'Latitude'} ${valeur} identique sur ${g.lieux.size} fokontany différents `
        + `(${g.autres.size} ${axe === 'lon' ? 'latitudes' : 'longitudes'} distinctes) : probable recopie dans Excel. `
        + 'Point ignoré pour situer les lieux');
      for (const l of g.lignes) l.coordSuspecte = true;
    }
  }

  // 2b. Un hôte est capturé une fois : un même identifiant à deux dates ou
  //     dans deux lieux trahit une faute de frappe.
  const parHote = new Map();
  for (const l of lignes) {
    if (!l.hote || !l.date) continue;
    const cle = l.hote.toUpperCase();
    if (!parHote.has(cle)) parHote.set(cle, new Map());
    const k = `${jour(l.date)}|${(l.fokontany ?? '').toLowerCase()}`;
    if (!parHote.get(cle).has(k)) parHote.get(cle).set(k, []);
    parHote.get(cle).get(k).push(l.rn);
  }
  for (const [hote, occurrences] of parHote) {
    if (occurrences.size < 2) continue;
    const detail = [...occurrences.keys()].map((k) => k.replace('|', ' à ')).join(' ; ');
    signalerGroupe([...occurrences.values()].flat(), 'erreur', 'HOTE_INCOHERENT',
      `Hôte ${hote} présent à plusieurs dates ou lieux (${detail}) : un hôte est capturé une seule fois`);
  }

  // 2c. Doublons d'identifiant de tube dans le fichier.
  const premiere = new Map();
  const repetes = new Map();
  for (const l of lignes) {
    if (!l.idTerrain) continue;
    if (!premiere.has(l.idTerrain)) premiere.set(l.idTerrain, l.rn);
    else {
      if (!repetes.has(l.idTerrain)) repetes.set(l.idTerrain, []);
      repetes.get(l.idTerrain).push(l.rn);
    }
  }
  for (const [idTube, rns] of repetes) {
    journal.push({ ligne: rns[0], idTerrain: idTube, niveau: 'erreur', code: 'DOUBLON',
      raison: `« ${idTube} » apparaît sur ${rns.length + 1} lignes (${compacterLignes([premiere.get(idTube), ...rns])}) — un tube = une ligne` });
    journal.resume.DOUBLON += rns.length - 1;
    for (const rn of rns) {
      collecteur.signaler(rn, 'erreur', 'DOUBLON', `« ${idTube} » déjà utilisé ligne ${premiere.get(idTube)}`);
      if (!parLigne.has(rn)) parLigne.set(rn, { erreur: false });
      parLigne.get(rn).erreur = true;
    }
  }

  // ── 3. Résolutions en base ──
  const accessibles = await getAccessibleProjetIds(req.user?.id, req.user?.role);

  // Projets
  const projets = new Map(); // code -> { code, nom, id|null, aCreer }
  for (const l of lignes) {
    if (!l.projetNom) continue;
    const { code, nom } = projetIdentite(l.projetNom);
    l.projetCode = code;
    if (projets.has(code)) continue;
    let p = await prisma.projet.findUnique({ where: { code }, select: { id: true } });
    p ??= await prisma.projet.findFirst({ where: { nom: { equals: nom, mode: 'insensitive' } }, select: { id: true } });
    const accessible = p ? (accessibles === null || accessibles.includes(p.id)) : accessibles === null;
    projets.set(code, { code, nom, id: p?.id ?? null, accessible });
  }
  for (const l of lignes) {
    const p = l.projetCode && projets.get(l.projetCode);
    if (p && !p.accessible) {
      signaler(l.rn, 'erreur', 'PROJET_INACCESSIBLE', p.id
        ? `Projet « ${p.nom} » hors de votre périmètre`
        : `Projet « ${p.nom} » inconnu — création réservée aux superviseurs`, l.idTerrain);
    }
  }

  // Campagnes → missions
  const datees = lignes.filter((l) => l.date && l.projetCode);
  const campagnes = regrouperCampagnes(datees.filter((l) => !l.missionFichier));
  const missions = new Map(); // ordreMission -> { ordreMission, projetCode, debut, fin, region, id|null }
  for (const l of datees) {
    if (l.missionFichier) {
      l.ordreMission = l.missionFichier.slice(0, 50);
      const m = missions.get(l.ordreMission) ?? { ordreMission: l.ordreMission, projetCode: l.projetCode, debut: l.date, fin: l.date, region: l.region };
      if (l.date < m.debut) m.debut = l.date;
      if (l.date > m.fin) m.fin = l.date;
      missions.set(l.ordreMission, m);
    } else {
      const c = campagnes.get(l.rn);
      l.ordreMission = c.ordreMission;
      if (!missions.has(c.ordreMission)) missions.set(c.ordreMission, { ...c });
    }
  }
  for (const m of missions.values()) {
    const ex = await prisma.mission.findUnique({ where: { ordreMission: m.ordreMission }, select: { id: true, projetId: true } });
    m.id = ex?.id ?? null;
    m.projetIdExistant = ex?.projetId ?? null;
  }
  for (const l of datees) {
    const m = missions.get(l.ordreMission);
    const p = projets.get(l.projetCode);
    // Projet encore inexistant (p.id null) : une mission déjà en base est
    // forcément rattachée à un autre projet.
    if (m.id && m.projetIdExistant !== (p.id ?? null)) {
      signaler(l.rn, 'erreur', 'MISSION_AUTRE_PROJET', `La mission « ${m.ordreMission} » existe déjà dans un autre projet`, l.idTerrain);
    } else if (m.id && accessibles !== null && !accessibles.includes(m.projetIdExistant)) {
      signaler(l.rn, 'erreur', 'PROJET_INACCESSIBLE', `Mission « ${m.ordreMission} » hors de votre périmètre`, l.idTerrain);
    }
  }

  // Taxonomie des tiques
  const cacheTaxo = new Map();
  for (const l of lignes) {
    if (!l.espece) continue;
    const t = await resoudreTaxo(cacheTaxo, l.espece);
    if (!t?.id) {
      const raison = t?.autreType
        ? `« ${l.espece} » est une taxonomie de type « ${t.autreType} », pas une tique`
        : `Espèce « ${l.espece} » introuvable dans le dictionnaire des tiques`;
      signaler(l.rn, 'erreur', 'TAXONOMIE_INTROUVABLE', raison, l.idTerrain);
    } else {
      l.taxonomieId = t.id;
      if (t.niveau === 'genre' && t.species) {
        signaler(l.rn, 'avertissement', 'ESPECE_AU_GENRE', `Espèce « ${t.species} » absente du dictionnaire — enregistrée au genre ${t.genus}`, l.idTerrain);
      }
    }
  }

  // Identifiants de tube déjà en base dans le même projet
  const parProjet = new Map();
  for (const l of lignes) {
    const p = l.projetCode && projets.get(l.projetCode);
    if (!p?.id || !l.idTerrain) continue;
    if (!parProjet.has(p.id)) parProjet.set(p.id, []);
    parProjet.get(p.id).push(l);
  }
  for (const [projetId, ls] of parProjet) {
    const existants = new Set();
    for (const lot of parLots([...new Set(ls.map((l) => l.idTerrain))], TAILLE_LOT_IN)) {
      const r = await prisma.tique.findMany({
        where: { idTerrain: { in: lot }, localite: { mission: { projetId } } },
        select: { idTerrain: true },
      });
      r.forEach((t) => existants.add(t.idTerrain));
    }
    for (const l of ls) {
      if (existants.has(l.idTerrain)) {
        signaler(l.rn, 'erreur', 'DEJA_EN_BASE', `Le tube « ${l.idTerrain} » existe déjà dans ce projet`, l.idTerrain);
      }
    }
  }

  // Hôtes déjà en base (identifiant unique dans toute l'application)
  const hotesFichier = [...new Set(lignes.filter((l) => l.hote).map((l) => l.hote))];
  const hotesExistants = new Map();
  for (const lot of parLots(hotesFichier, TAILLE_LOT_IN)) {
    const r = await prisma.hote.findMany({
      where: { idTerrain: { in: lot } },
      select: { id: true, idTerrain: true, methode: { select: { localite: { select: { mission: { select: { projetId: true } } } } } } },
    });
    r.forEach((h) => hotesExistants.set(h.idTerrain, { id: h.id, projetId: h.methode.localite.mission.projetId }));
  }
  for (const l of lignes) {
    const h = l.hote && hotesExistants.get(l.hote);
    const p = l.projetCode && projets.get(l.projetCode);
    if (h && p && h.projetId !== (p.id ?? null)) {
      signaler(l.rn, 'erreur', 'HOTE_AUTRE_PROJET', `L'hôte « ${l.hote} » existe déjà dans un autre projet`, l.idTerrain);
    }
  }

  // Espèce d'hôte, si la colonne est fournie
  const cacheHote = new Map();
  for (const l of lignes) {
    if (!l.especeHote) continue;
    l.taxonomieHoteId = await resoudreTaxoHote(cacheHote, l.especeHote);
    if (!l.taxonomieHoteId) {
      signaler(l.rn, 'avertissement', 'ESPECE_HOTE_INTROUVABLE',
        `Espèce d'hôte « ${l.especeHote} » absente du dictionnaire des hôtes — hôte enregistré « ${HOTE_NON_IDENTIFIE} »`, l.idTerrain);
    }
  }

  // Boîtes : un numéro seul devient « <PROJET>-BOITE-<n> »
  const boites = new Map(); // code -> { code, id|null, projetId|null, tubes }
  for (const l of lignes) {
    const b = texte(lire(ws.getRow(l.rn), 'boite'));
    if (!b || !l.projetCode) continue;
    l.boiteCode = (/^\d+$/.test(b) ? `${l.projetCode}-BOITE-${b}` : b.toUpperCase()).slice(0, 50);
    if (!boites.has(l.boiteCode)) boites.set(l.boiteCode, { code: l.boiteCode, tubes: 0, projetCode: l.projetCode });
    boites.get(l.boiteCode).tubes++;
  }
  for (const b of boites.values()) {
    const ex = await prisma.container.findUnique({ where: { code: b.code }, select: { id: true, mission: { select: { projetId: true } } } });
    b.id = ex?.id ?? null;
    b.projetIdExistant = ex?.mission.projetId ?? null;
  }
  for (const l of lignes) {
    const b = l.boiteCode && boites.get(l.boiteCode);
    const p = l.projetCode && projets.get(l.projetCode);
    if (b?.id && p && b.projetIdExistant !== (p.id ?? null)) {
      signaler(l.rn, 'erreur', 'BOITE_AUTRE_PROJET', `La boîte « ${b.code} » appartient à un autre projet`, l.idTerrain);
    }
  }
  for (const b of boites.values()) {
    if (b.tubes > CAPACITE_BOITE) {
      journal.push({ ligne: 0, idTerrain: null, niveau: 'avertissement', code: 'BOITE_PLEINE',
        raison: `Boîte « ${b.code} » : ${b.tubes} tubes pour ${CAPACITE_BOITE} places` });
    }
  }

  // Type de méthode « Collecte sur hôte »
  const typeMethode = await prisma.typeMethodeCollecte.findUnique({ where: { code: CODE_METHODE }, select: { id: true, actif: true, nocturne: true } });
  if (!typeMethode) {
    return { refus: { error: `Le type de méthode « ${CODE_METHODE} » (Collecte sur hôte) est absent du référentiel : ajoutez-le dans le dictionnaire avant d'importer des tiques.`, colonnes: entete.colonnes } };
  }

  // ── 4. Verdict ──
  const valides = lignes.filter((l) => !parLigne.get(l.rn)?.erreur);
  const nbAvert = lignes.filter((l) => parLigne.has(l.rn) && !parLigne.get(l.rn).erreur).length;

  const rapport = {
    total: lignes.length,
    valid: valides.length,
    erreurs: lignes.length - valides.length,
    avertissements: nbAvert,
    resume: journal.resume,
    colonnes: entete.colonnes,
    logs: journal.finaliser(),
    logsTronques: journal.omis,
    lignesACorriger: collecteur.lignesEnErreur().length,
    dejaImporte,
    peutForcer: peutForcerReimport(req.user),
    // Propre aux tiques : ce que l'import va créer, pour le valider à l'aperçu.
    campagnes: [...missions.values()]
      .filter((m) => valides.some((l) => l.ordreMission === m.ordreMission))
      .map((m) => ({
        ordreMission: m.ordreMission, existe: Boolean(m.id),
        debut: jour(m.debut), fin: jour(m.fin), region: m.region ?? null,
        tubes: valides.filter((l) => l.ordreMission === m.ordreMission).length,
      })),
  };

  const plan = { lignes: valides, projets, missions, boites, typeMethodeId: typeMethode.id, typeNocturne: typeMethode.nocturne, hotesExistants };
  return { rapport, plan, collecteur, wb, ws, hMap: { ...entete.hMap, __position: position } };
}

// ── Écriture ──────────────────────────────────────────────────────────

/** Moyenne des points fiables (hors coordonnées signalées suspectes). */
function centre(ls) {
  const ok = ls.filter((l) => l.lat !== null && l.lon !== null && !l.coordSuspecte);
  if (!ok.length) return { lat: null, lon: null };
  const moy = (k) => Math.round((ok.reduce((s, l) => s + l[k], 0) / ok.length) * 1e7) / 1e7;
  return { lat: moy('lat'), lon: moy('lon') };
}
function altitudeMoyenne(ls) {
  const ok = ls.filter((l) => l.altitude !== null);
  return ok.length ? Math.round((ok.reduce((s, l) => s + l.altitude, 0) / ok.length) * 10) / 10 : null;
}

/** Notes de la tique : statut en collection + commentaire du fichier. */
function notesTique(l) {
  const parts = [];
  if (l.statut) parts.push(`Statut en collection : ${l.statut}`);
  if (l.notesFichier) parts.push(l.notesFichier);
  return parts.length ? parts.join(' — ') : null;
}

/**
 * Exécute le plan dans UNE transaction : soit tout est enregistré, soit rien.
 * @returns {{ importes, crees, parMission }}
 */
async function ecrire(plan, { req, empreinte, force, debut, total }) {
  const { lignes, projets, missions, boites, typeMethodeId, typeNocturne, hotesExistants } = plan;
  const crees = { projets: [], missions: [], localites: [], methodes: 0, hotes: 0, boites: 0 };
  const userId = req.user.id;

  return prisma.$transaction(async (tx) => {
    const accessibles = await getAccessibleProjetIds(req.user?.id, req.user?.role);

    // Projets
    const projetId = new Map();
    for (const code of new Set(lignes.map((l) => l.projetCode))) {
      const p = projets.get(code);
      const logs = { push: (e) => { if (e.code === 'PROJET_CREE') crees.projets.push({ nom: p.nom }); } };
      const { projet } = await findOrCreateProjet(tx, p.nom, logs, accessibles);
      projetId.set(code, projet.id);
    }

    // Missions (une par campagne)
    const missionId = new Map();
    for (const ordre of new Set(lignes.map((l) => l.ordreMission))) {
      const m = missions.get(ordre);
      let ex = await tx.mission.findUnique({ where: { ordreMission: ordre }, select: { id: true } });
      if (!ex) {
        ex = await tx.mission.create({
          data: {
            ordreMission: ordre, projetId: projetId.get(m.projetCode),
            dateDebut: m.debut, dateFin: m.fin,
            objet: `Collecte de tiques sur hôtes${m.region ? ` — ${m.region}` : ''} (mission créée par l'import Excel)`,
          },
          select: { id: true },
        });
        crees.missions.push({ ordreMission: ordre });
      }
      missionId.set(ordre, ex.id);
    }

    // Localités : le fokontany, dans sa commune, pour chaque mission
    const localiteId = new Map();
    const parLocalite = new Map();
    for (const l of lignes) {
      l.localiteCle = `${l.ordreMission}|${slug(`${l.commune ?? ''}_${l.fokontany}`)}`;
      if (!parLocalite.has(l.localiteCle)) parLocalite.set(l.localiteCle, []);
      parLocalite.get(l.localiteCle).push(l);
    }
    for (const [cle, ls] of parLocalite) {
      const l0 = ls[0];
      const mId = missionId.get(l0.ordreMission);
      const code = slug(`${l0.commune ?? ''}_${l0.fokontany}`).slice(0, 50);
      let loc = await tx.localite.findFirst({ where: { missionId: mId, code }, select: { id: true } });
      if (!loc) {
        const { lat, lon } = centre(ls);
        loc = await tx.localite.create({
          data: {
            missionId: mId, code, nom: l0.fokontany.slice(0, 200),
            region: l0.region, district: l0.district, commune: l0.commune, fokontany: l0.fokontany,
            latitude: lat, longitude: lon, altitudeM: altitudeMoyenne(ls),
          },
          select: { id: true },
        });
        crees.localites.push({ nom: l0.fokontany, mission: l0.ordreMission });
      }
      localiteId.set(cle, loc.id);
    }

    // Méthodes : une collecte sur hôte par localité et par jour
    const methodeId = new Map();
    const parMethode = new Map();
    for (const l of lignes) {
      l.methodeCle = `${l.localiteCle}|${jour(l.date)}`;
      if (!parMethode.has(l.methodeCle)) parMethode.set(l.methodeCle, []);
      parMethode.get(l.methodeCle).push(l);
    }
    for (const [cle, ls] of parMethode) {
      const locId = localiteId.get(ls[0].localiteCle);
      const identite = { localiteId: locId, typeMethodeId, numero: 1, interieurExterieur: null, dateReleve: ls[0].date };
      let m = await tx.methodeCollecte.findFirst({ where: identite, select: { id: true } });
      if (!m) {
        const { lat, lon } = centre(ls);
        m = await tx.methodeCollecte.create({
          data: { ...identite, datePose: datePoseDe(ls[0].date, typeNocturne), latitude: lat, longitude: lon, altitudeM: altitudeMoyenne(ls) },
          select: { id: true },
        });
        crees.methodes++;
      }
      methodeId.set(cle, m.id);
    }

    // Hôtes
    let taxoNonIdentifie = null;
    const hoteId = new Map();
    for (const l of lignes) {
      if (!l.hote || hoteId.has(l.hote)) continue;
      const existant = hotesExistants.get(l.hote);
      if (existant) { hoteId.set(l.hote, existant.id); continue; }
      let taxo = l.taxonomieHoteId ?? null;
      if (!taxo) {
        if (!taxoNonIdentifie) {
          const t = await tx.taxonomieHote.findFirst({ where: { nom: HOTE_NON_IDENTIFIE, parentId: null }, select: { id: true } })
            ?? await tx.taxonomieHote.create({
              data: { niveau: 'espece', nom: HOTE_NON_IDENTIFIE, description: 'Hôtes importés sans espèce : à préciser depuis la fiche de l\'hôte.', createdById: userId },
              select: { id: true },
            });
          taxoNonIdentifie = t.id;
        }
        taxo = taxoNonIdentifie;
      }
      const h = await tx.hote.create({
        data: { idTerrain: l.hote.slice(0, 50), methodeId: methodeId.get(l.methodeCle), taxonomieHoteId: taxo },
        select: { id: true },
      });
      hoteId.set(l.hote, h.id);
      crees.hotes++;
    }

    // Boîtes
    const boiteId = new Map();
    for (const l of lignes) {
      if (!l.boiteCode || boiteId.has(l.boiteCode)) continue;
      const b = boites.get(l.boiteCode);
      let c = await tx.container.findUnique({ where: { code: b.code }, select: { id: true } });
      if (!c) {
        c = await tx.container.create({
          data: { code: b.code, type: 'BOITE', capacity: CAPACITE_BOITE, missionId: missionId.get(l.ordreMission), createdById: userId,
                  notes: 'Boîte de stockage des tiques, créée par l\'import Excel.' },
          select: { id: true },
        });
        crees.boites++;
      }
      boiteId.set(l.boiteCode, c.id);
    }

    // Tiques
    const donnees = lignes.map((l) => ({
      idTerrain:   l.idTerrain,
      methodeId:   methodeId.get(l.methodeCle),
      localiteId:  localiteId.get(l.localiteCle),
      hoteId:      l.hote ? hoteId.get(l.hote) : null,
      taxonomieId: l.taxonomieId,
      nombre:      l.nombre,
      sexe:        l.sexe,
      stade:       l.stade,
      gorge:       l.gorge,
      partieCorpsHote: l.partieCorps,
      containerId: l.boiteCode ? boiteId.get(l.boiteCode) : null,
      position:    l.position,
      dateCollecte: l.date,
      notes:       notesTique(l),
    }));
    for (const lot of parLots(donnees, TAILLE_LOT_INSERT)) {
      try {
        const crees = await tx.tique.createManyAndReturn({ data: lot, select: { id: true, taxonomieId: true } });
        await premieresDeterminations(tx, 'tique', crees, userId);
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(`Import annulé : ${messageErreurBdd(err, 'insertion tiques')}`, err?.code === 'P2002' ? 409 : 500);
      }
    }

    // Audit : une entrée par mission, porteuse de l'empreinte (garde anti-ré-import)
    const parMission = new Map();
    for (const l of lignes) parMission.set(l.ordreMission, (parMission.get(l.ordreMission) ?? 0) + 1);
    const dureeSec = Math.round((Date.now() - debut) / 100) / 10;
    await tx.auditLog.createMany({
      data: [...parMission].map(([ordre, n]) => buildAuditData({
        req, action: ACTIONS.CREATE, entity: ENTITE_AUDIT, entityId: missionId.get(ordre),
        newValues: {
          fichier: req.file?.originalname ?? null, empreinte, force,
          ordreMission: ordre, importes: n, lignesFichier: total, ignorees: total - lignes.length, dureeSec,
          creesAuto: { projets: crees.projets.map((p) => p.nom), missions: crees.missions.map((m) => m.ordreMission),
                       localites: crees.localites.length, hotes: crees.hotes, boites: crees.boites },
        },
      })),
    });

    return { importes: lignes.length, crees, parMission };
  }, { timeout: TX_TIMEOUT_MS, maxWait: TX_MAXWAIT_MS });
}

/** Colonnes à surligner pour un code, dans le fichier « à corriger ». */
function colonnesPour(position) {
  return (code) => [...new Set((CHAMPS_PAR_CODE[code] ?? []).map((c) => position[c]).filter(Boolean))];
}

/**
 * Point d'entrée de l'import : analyse, garde anti-ré-import, écriture.
 */
async function importer(req, { force }) {
  const debut = Date.now();
  const analyse = await analyser(req);
  if (analyse.refus) return { statut: 400, corps: analyse.refus };
  const { rapport, plan } = analyse;

  if (rapport.dejaImporte && !force) {
    return { statut: 409, corps: {
      error: 'Ce fichier a déjà été importé.', dejaImporte: rapport.dejaImporte, peutForcer: rapport.peutForcer,
    } };
  }
  if (!plan.lignes.length) {
    return { statut: 422, corps: { error: 'Aucune ligne valide : rien n\'a été importé.', ...rapport } };
  }

  const empreinte = empreinteFichier(req.file.buffer);
  const { importes, crees } = await ecrire(plan, { req, empreinte, force, debut, total: rapport.total });
  notifierActivite(req.user.id);

  return { statut: 201, corps: {
    message: `${importes} tube(s) de tiques importé(s)`,
    imported: importes,
    skipped: rapport.total - importes,
    total: rapport.total,
    dureeSec: Math.round((Date.now() - debut) / 100) / 10,
    crees: {
      projets: crees.projets, missions: crees.missions,
      localites: crees.localites.map((l) => ({ nom: l.nom, mission: l.mission })),
      hotes: crees.hotes, boites: crees.boites, methodes: crees.methodes,
    },
    resume: rapport.resume,
    colonnes: rapport.colonnes,
    logs: rapport.logs,
    logsTronques: rapport.logsTronques,
    campagnes: rapport.campagnes,
  }, analyse };
}

module.exports = {
  analyser, importer, colonnesPour,
  COLONNES, ENTITE_AUDIT, HOTE_NON_IDENTIFIE, CODE_METHODE,
  // Partagés avec l'import des rongeurs et de leurs puces (importPuces.js).
  outils: {
    normaliserEntete, texte, decimal, slug, jour, regrouperCampagnes,
    resoudreTaxoHote, centre, altitudeMoyenne, BORNES_MADAGASCAR,
  },
  __test__: { normaliserEntete, texte, decimal, normaliserIdTube, regrouperCampagnes, STADES, SEXES, GORGEMENTS, STATUTS, ECART_CAMPAGNE_JOURS },
};
