// backend/src/services/importPuces.js
//
// Import Excel des rongeurs et de leurs puces (2026-12-09).
//
// Format visé : les fiches de capture et de dissection des investigations peste,
// une ligne par RONGEUR (« ID.mamm »), avec le piège qui l'a pris, ses mesures,
// sa dissection et le NOMBRE de puces trouvées sur lui. Les puces n'y sont pas
// identifiées : elles le seront au laboratoire.
// Exemple de référence : INVESTIGATION_PESTE_AMBALAVAO_2026.xlsx.
//
// Ce que l'import crée, dans l'ordre de la hiérarchie du domaine :
//   Projet → Mission → Localité (hameau) → Méthode (piège × nuit) → Hôte → Puce
//
//   · une mission par campagne quand le fichier n'a pas d'ordre de mission
//     (même règle que les tiques : projet, région, dates à moins de 20 jours) ;
//     les missionnaires sont reliés au dictionnaire Personnel quand leur nom
//     y est trouvé sans ambiguïté ;
//   · une localité par hameau, codée par son sigle (ABS, AMH…) ;
//   · une méthode par piège et par nuit : type BTS ou Sherman, intérieur ou
//     extérieur, coordonnées, emplacement (M01, E05) et appât en notes ;
//   · un hôte par ligne, avec biométrie et code de dissection — y compris les
//     rongeurs sans puces, qui comptent pour l'indice pulicidien ;
//   · un LOT de puces par rongeur porteur, enregistré à l'ordre Siphonaptera
//     (« non identifiées ») : il se divise ensuite par espèce et par sexe au
//     moment de l'identification.
//
// Les outils de lecture (en-têtes, nettoyage, campagnes) sont ceux de l'import
// des tiques : une seule façon de lire un fichier de terrain.

const prisma = require('../config/prisma');
const { normalizeCellValue } = require('../utils/importMappings');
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
const {
  normaliserEntete, texte, decimal, slug, jour, regrouperCampagnes,
  resoudreTaxoHote, centre, altitudeMoyenne, BORNES_MADAGASCAR,
} = require('./importTiques').outils;
const { HOTE_NON_IDENTIFIE } = require('./importTiques');

const ENTITE_AUDIT = 'ImportPuces';

/** Type de méthode de repli, et types propres à chaque piège. */
const CODE_METHODE_DEFAUT = 'PIEGE-RG';
const PIEGES = {
  BTS: 'BTS',
  SH: 'SHERMAN', SHERMAN: 'SHERMAN', SHERMANN: 'SHERMAN',
};

/** Solutions des puces : BHI (culture Y. pestis) et bocal (tri ultérieur). */
const CONSERVATIONS = { BHI: 'BHI', BOCAL: 'Bocal' };

/** Les puces non identifiées sont rattachées à l'ordre. */
const ORDRE_PUCES = 'Siphonaptera';

/** Suffixe de l'identifiant du lot de puces d'un rongeur : TNK1 → TNK1-P. */
const SUFFIXE_LOT = '-P';

// ── Colonnes reconnues ──────────────────────────────────────────────
// Alias comparés après normalisation (« Sexe.rat » → SEXE_RAT,
// « date.dissection » → DATE_DISSECTION). Le premier alias est celui du modèle.
const COLONNES = [
  { cle: 'hote',         requis: true, alias: ['ID_MAMM', 'ID_HOTE', 'ID_HOST', 'HOST_ID', 'ID_RONGEUR', 'ID_ANIMAL'] },
  { cle: 'projet',       requis: true, alias: ['PROJET', 'PROJECT'] },
  { cle: 'mission',      alias: ['MISSION_ORDER_NUMBER', 'MISSION', 'ORDRE_MISSION'] },
  { cle: 'date',         requis: true, alias: ['DATE_DISSECTION', 'DATE_DE_DISSECTION', 'DATE_CAPTURE', 'DATE_DE_CAPTURE', 'DATE_OF_COLLECTION', 'DATE_COLLECTE', 'DATE'] },
  { cle: 'nuit',         alias: ['NUITE', 'NUIT', 'NIGHT'] },
  { cle: 'region',       alias: ['REGION'] },
  { cle: 'district',     alias: ['DISTRICT'] },
  { cle: 'commune',      alias: ['COMMUNE'] },
  { cle: 'fokontany',    requis: true, alias: ['FOKONTANY'] },
  { cle: 'hameau',       alias: ['HAMEAU', 'VILLAGE', 'SITE'] },
  { cle: 'sigle',        alias: ['SIGLE_HAMEAU', 'CODE_HAMEAU', 'SIGLE'] },
  { cle: 'piege',        alias: ['METHODE_CAP', 'METHODE_CAPTURE', 'TYPE_PIEGE', 'PIEGE', 'TRAP_TYPE'] },
  { cle: 'appat',        alias: ['TYPE_APPAT', 'APPAT', 'BAIT'] },
  { cle: 'endroit',      alias: ['ENDROIT_PIEGE', 'INTERIEUR_EXTERIEUR', 'OUTDOORS_INDOORS', 'INDOOR_OUTDOOR'] },
  { cle: 'emplacement',  alias: ['LOCALISATION_PIEGE', 'CODE_PIEGE', 'EMPLACEMENT_PIEGE', 'TRAP_ID'] },
  { cle: 'latitude',     alias: ['LATITUDE', 'DECIMAL_LATITUDE', 'LAT'] },
  { cle: 'longitude',    alias: ['LONGITUDE', 'DECIMAL_LONGITUDE', 'LONG', 'LON'] },
  { cle: 'altitude',     alias: ['ALTITUDE', 'ELEVATION', 'ALT'] },
  { cle: 'especeHote',   alias: ['HOTE', 'ESPECE_HOTE', 'HOST_SPECIES', 'ESPECE'] },
  { cle: 'sexeHote',     alias: ['SEXE_RAT', 'SEXE_HOTE', 'SEXE', 'SEX'] },
  { cle: 'poids',        alias: ['POIDS', 'POIDS_G', 'WEIGHT'] },
  { cle: 'teteCorps',    alias: ['TETE_CORPS', 'TETE_ET_CORPS', 'HEAD_BODY'] },
  { cle: 'queue',        alias: ['QUEUE', 'TAIL'] },
  { cle: 'oreille',      alias: ['OREILLE', 'EAR'] },
  { cle: 'patte',        alias: ['PATTE_POSTERIEUR', 'PATTE_POSTERIEURE', 'PATTE', 'HIND_FOOT'] },
  { cle: 'dissection',   alias: ['DISSECTION'] },
  { cle: 'pucesTerrain', alias: ['NB_PUCES_TERRAIN', 'NB_PUCES', 'NOMBRE_PUCES', 'PUCES'] },
  { cle: 'pucesLabo',    alias: ['NB_PUCES_LABO'] },
  { cle: 'conservation', alias: ['CONSERV_PUCES', 'CONSERVATION_PUCES', 'CONSERVATION', 'SOLUTION'] },
  { cle: 'missionnaires', alias: ['MISSIONNAIRE', 'MISSIONNAIRES', 'COLLECTEURS', 'COLLECTED_BY'] },
  { cle: 'notes',        alias: ['OBSERVATIONS', 'OBSERVATION', 'REMARQUES', 'REMARKS', 'NOTES', 'COMMENTAIRE'] },
];

const ALIAS_VERS_CLE = new Map();
for (const c of COLONNES) for (const a of c.alias) ALIAS_VERS_CLE.set(normaliserEntete(a), c.cle);

function lireEntete(ws) {
  const position = {};
  const hMap = {};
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

const SEXES_HOTE = { M: 'M', MALE: 'M', MALES: 'M', F: 'F', FEMELLE: 'F', FEMALE: 'F', FEMELLES: 'F' };
const ENDROITS = {
  INTERIEUR: 'interieur', INT: 'interieur', IN: 'interieur', INDOOR: 'interieur', INDOORS: 'interieur', I: 'interieur',
  EXTERIEUR: 'exterieur', EXT: 'exterieur', OUT: 'exterieur', OUTDOOR: 'exterieur', OUTDOORS: 'exterieur', E: 'exterieur',
};

const CHAMPS_PAR_CODE = {
  ID_MANQUANT: ['hote'], DOUBLON: ['hote'], DEJA_EN_BASE: ['hote'],
  PROJET_MANQUANT: ['projet'], PROJET_INACCESSIBLE: ['projet'], MISSION_AUTRE_PROJET: ['mission'],
  DATE_MANQUANTE: ['date'], DATE_INVALIDE: ['date'],
  FOKONTANY_MANQUANT: ['fokontany'], SIGLE_AMBIGU: ['sigle', 'hameau'],
  PIEGE_INCONNU: ['piege'], ENDROIT_INCONNU: ['endroit'],
  COORD_INVALIDE: ['latitude', 'longitude'], COORD_INCOMPLETE: ['latitude', 'longitude'],
  COORD_HORS_MADAGASCAR: ['latitude', 'longitude'], COORD_INVERSEES: ['latitude', 'longitude'],
  ALTITUDE_INVALIDE: ['altitude'], ALTITUDE_SUSPECTE: ['altitude'],
  ESPECE_HOTE_MANQUANTE: ['especeHote'], ESPECE_HOTE_INTROUVABLE: ['especeHote'], SEXE_INCONNU: ['sexeHote'],
  MESURE_INVALIDE: ['poids', 'teteCorps', 'queue', 'oreille'],
  NOMBRE_PUCES_INVALIDE: ['pucesTerrain', 'pucesLabo'],
  CONSERVATION_INCONNUE: ['conservation'], CONSERVATION_SANS_PUCE: ['conservation', 'pucesTerrain', 'pucesLabo'],
};

/** « Berthin/Lanto, Koloina et Rico » → ['Berthin', 'Lanto', 'Koloina', 'Rico']. */
const separerNoms = (s) => (s ?? '')
  .split(/\s*(?:[/,;&+]|\bet\b)\s*/i)
  .map((n) => n.trim())
  .filter(Boolean);

/** Mot comparable : sans accents, en majuscules. */
const motCle = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/**
 * Relie des noms de missionnaires aux fiches Personnel : un nom est retenu s'il
 * correspond exactement à une fiche, ou à UN mot d'une seule fiche (« Rico » →
 * « Rico Andriniaina RANDRENJARISON »). Deux fiches possibles = ambigu, pas relié.
 * Pur : testé à part.
 */
function relierPersonnel(noms, personnel) {
  const relies = new Map(); // nom -> id
  const inconnus = [];
  for (const nom of noms) {
    const cible = motCle(nom);
    const exact = personnel.filter((p) => motCle(p.nom) === cible);
    const parMot = exact.length ? exact
      : personnel.filter((p) => motCle(p.nom).split(/[\s-]+/).includes(cible));
    if (parMot.length === 1) relies.set(nom, parMot[0].id);
    else inconnus.push(nom);
  }
  return { relies, inconnus };
}

/** Entier ≥ 0, ou null si vide. */
function entierPositif(v) {
  const d = decimal(v);
  if (d.valeur === null) return { valeur: null, invalide: d.invalide };
  if (!Number.isInteger(d.valeur) || d.valeur < 0) return { valeur: null, invalide: true };
  return { valeur: d.valeur, invalide: false };
}

/** Effectif du lot : le comptage terrain, ou à défaut celui du labo. Pur. */
function effectifLot(terrain, labo) {
  if (terrain > 0) return terrain;
  if (labo > 0) return labo;
  return 0;
}

async function importAnterieur(empreinte) {
  const entrees = await prisma.auditLog.findMany({
    where:   { entity: ENTITE_AUDIT, newValues: { path: ['empreinte'], equals: empreinte } },
    orderBy: { createdAt: 'asc' },
    take:    20,
    select:  { createdAt: true, newValues: true, user: { select: { nom: true, prenom: true } } },
  });
  return entrees.find((e) => Number(e.newValues?.importes ?? 0) > 0) ?? null;
}

// ── Analyse ───────────────────────────────────────────────────────────

async function analyser(req) {
  const wb = await chargerClasseurUtilisateur(req.file.buffer);
  const ws = premiereFeuille(wb);
  assertVolumeTraitable(ws);

  const entete = lireEntete(ws);
  if (entete.manquantes.length) {
    return { refus: {
      error: `Colonne(s) obligatoire(s) manquante(s) : ${entete.manquantes.join(', ')}. `
           + 'Utilisez le modèle Excel des rongeurs et puces, ou renommez la colonne correspondante.',
      colonnes: entete.colonnes,
    } };
  }
  const { position } = entete;
  const lire = (row, cle) => (position[cle] ? row.getCell(position[cle]).value : null);

  // Référentiels indispensables : sans eux, rien ne peut s'écrire.
  const [ordrePuces, typesMethode] = await Promise.all([
    prisma.taxonomieSpecimen.findFirst({
      where: { niveau: 'ordre', type: 'puce', actif: true, nom: { equals: ORDRE_PUCES, mode: 'insensitive' } },
      select: { id: true },
    }),
    prisma.typeMethodeCollecte.findMany({
      where: { code: { in: [CODE_METHODE_DEFAUT, ...new Set(Object.values(PIEGES))] }, actif: true },
      select: { id: true, code: true, nocturne: true },
    }),
  ]);
  if (!ordrePuces) {
    return { refus: { error: `L'ordre « ${ORDRE_PUCES} » (type puce) est absent du dictionnaire : il porte les puces non identifiées.`, colonnes: entete.colonnes } };
  }
  const typeParCode = new Map(typesMethode.map((t) => [t.code, t.id]));
  const nocturnes   = typesMethode.filter((t) => t.nocturne).map((t) => t.code);
  if (!typeParCode.has(CODE_METHODE_DEFAUT)) {
    return { refus: { error: `Le type de méthode « ${CODE_METHODE_DEFAUT} » (Piège à rongeurs) est absent du référentiel.`, colonnes: entete.colonnes } };
  }

  const journal = nouveauJournal();
  const collecteur = nouveauCollecteur();
  const parLigne = new Map();
  const marquer = (rn, niveau) => {
    if (!parLigne.has(rn)) parLigne.set(rn, { erreur: false });
    if (niveau === 'erreur') parLigne.get(rn).erreur = true;
  };
  const signaler = (rn, niveau, code, raison, idTerrain = null) => {
    journal.push({ ligne: rn, idTerrain, niveau, code, raison });
    collecteur.signaler(rn, niveau, code, raison);
    marquer(rn, niveau);
  };
  const signalerGroupe = (lignes, niveau, code, raison) => {
    journal.push({ ligne: lignes[0], idTerrain: null, niveau, code,
      raison: `${raison} — ${lignes.length} ligne(s) : ${compacterLignes(lignes)}` });
    if (niveau === 'erreur') journal.resume[code] += lignes.length - 1;
    for (const rn of lignes) { collecteur.signaler(rn, niveau, code, raison); marquer(rn, niveau); }
  };

  const precedent = await importAnterieur(empreinteFichier(req.file.buffer));
  const dejaImporte = precedent ? decrireImportAnterieur(precedent) : null;
  if (dejaImporte) {
    journal.push({ ligne: 0, idTerrain: null, niveau: 'erreur', code: 'FICHIER_DEJA_IMPORTE',
      raison: `Ce fichier a déjà été importé le ${jour(dejaImporte.date)} par ${dejaImporte.par}`
            + ` (${dejaImporte.importes ?? '?'} rongeur(s)) — l'import sera refusé.` });
  }

  // ── 1. Lecture ligne par ligne ──
  const lignes = [];
  const piegesInconnus = new Map();   // valeur -> lignes
  const conservInconnues = new Map(); // valeur -> lignes
  ws.eachRow((row, rn) => {
    if (rn === 1) return;
    const brut = {};
    for (const c of COLONNES) brut[c.cle] = lire(row, c.cle);
    if (Object.values(brut).every((v) => texte(v) === null)) return;

    const l = { rn };
    l.hote = texte(brut.hote)?.replace(/\s+/g, '').toUpperCase() ?? null;
    const id = l.hote;
    l.projetNom = texte(brut.projet);
    l.missionFichier = texte(brut.mission);
    l.region = texte(brut.region);
    l.district = texte(brut.district);
    l.commune = texte(brut.commune);
    l.fokontany = texte(brut.fokontany);
    l.hameau = texte(brut.hameau);
    l.sigle = texte(brut.sigle)?.toUpperCase() ?? null;
    l.nuit = texte(brut.nuit)?.toUpperCase() ?? null;
    l.appat = texte(brut.appat);
    l.emplacement = texte(brut.emplacement)?.toUpperCase().slice(0, 20) ?? null;
    l.especeHote = texte(brut.especeHote);
    l.pattePosterieure = texte(brut.patte)?.replace(/\s+/g, '').slice(0, 20) ?? null;
    l.dissection = texte(brut.dissection)?.slice(0, 100) ?? null;
    l.notesFichier = texte(brut.notes);
    l.missionnaires = separerNoms(texte(brut.missionnaires));

    if (!l.hote) signaler(rn, 'erreur', 'ID_MANQUANT', 'Identifiant du rongeur manquant');
    else if (l.hote.length > 46) signaler(rn, 'erreur', 'ID_MANQUANT', 'Identifiant du rongeur trop long (46 caractères au plus)', id);
    if (!l.projetNom) signaler(rn, 'erreur', 'PROJET_MANQUANT', 'Projet manquant', id);
    if (!l.fokontany) signaler(rn, 'erreur', 'FOKONTANY_MANQUANT', 'Fokontany manquant : le rongeur ne peut pas être rattaché à un lieu', id);

    // Date de dissection = date de collecte du rongeur et de ses puces.
    const dateBrute = normalizeCellValue(brut.date);
    l.date = toDate(dateBrute);
    if (!l.date) {
      if (texte(dateBrute) === null) signaler(rn, 'erreur', 'DATE_MANQUANTE', 'Date manquante : elle détermine la campagne (mission)', id);
      else signaler(rn, 'erreur', 'DATE_INVALIDE', `Date illisible : « ${texte(dateBrute)} »`, id);
    } else {
      l.date = new Date(Date.UTC(l.date.getUTCFullYear(), l.date.getUTCMonth(), l.date.getUTCDate()));
    }

    // Piège
    const piegeBrut = texte(brut.piege);
    l.piegeLibelle = piegeBrut;
    l.codeMethode = piegeBrut ? (PIEGES[normaliserEntete(piegeBrut)] ?? null) : null;
    if (piegeBrut && !l.codeMethode) {
      if (!piegesInconnus.has(piegeBrut)) piegesInconnus.set(piegeBrut, []);
      piegesInconnus.get(piegeBrut).push(rn);
    }
    if (!l.codeMethode || !typeParCode.has(l.codeMethode)) l.codeMethode = CODE_METHODE_DEFAUT;

    const endroitBrut = texte(brut.endroit);
    l.endroit = endroitBrut ? (ENDROITS[normaliserEntete(endroitBrut)] ?? null) : null;
    if (endroitBrut && !l.endroit) signaler(rn, 'avertissement', 'ENDROIT_INCONNU', `Emplacement « ${endroitBrut} » non reconnu (Intérieur ou Extérieur attendu) — laissé vide`, id);

    // Coordonnées (texte « -22.168334 » accepté)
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
          signaler(rn, 'avertissement', 'COORD_HORS_MADAGASCAR', `Point (${l.lat}, ${l.lon}) hors de Madagascar — ignoré`, id);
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

    // Hôte : espèce, sexe, biométrie
    if (!l.especeHote) signaler(rn, 'avertissement', 'ESPECE_HOTE_MANQUANTE', `Espèce du rongeur manquante — enregistré « ${HOTE_NON_IDENTIFIE} »`, id);
    const sexeBrut = texte(brut.sexeHote);
    l.sexe = sexeBrut ? (SEXES_HOTE[normaliserEntete(sexeBrut)] ?? null) : 'inconnu';
    if (!l.sexe) { signaler(rn, 'avertissement', 'SEXE_INCONNU', `Sexe « ${sexeBrut} » non reconnu (M ou F attendu) — enregistré « inconnu »`, id); l.sexe = 'inconnu'; }

    const illisibles = [];
    for (const [cle, champ, libelle, max] of [
      ['poids', 'poidsG', 'poids', 5000], ['teteCorps', 'teteCorpsMm', 'tête + corps', 1000],
      ['queue', 'queueMm', 'queue', 1000], ['oreille', 'oreilleMm', 'oreille', 200],
    ]) {
      const d = decimal(brut[cle]);
      if (d.invalide || (d.valeur !== null && (d.valeur < 0 || d.valeur > max))) { illisibles.push(`${libelle} « ${texte(brut[cle])} »`); l[champ] = null; }
      else l[champ] = d.valeur;
    }
    if (illisibles.length) signaler(rn, 'avertissement', 'MESURE_INVALIDE', `Mesure(s) illisible(s) ou hors bornes : ${illisibles.join(', ')} — ignorée(s)`, id);

    // Puces
    const terrain = entierPositif(brut.pucesTerrain);
    const labo = entierPositif(brut.pucesLabo);
    if (terrain.invalide || labo.invalide) {
      signaler(rn, 'avertissement', 'NOMBRE_PUCES_INVALIDE',
        `Nombre de puces illisible (terrain « ${texte(brut.pucesTerrain)} », labo « ${texte(brut.pucesLabo)} ») — entier ≥ 0 attendu`, id);
    }
    l.pucesTerrain = terrain.valeur;
    l.pucesLabo = labo.valeur;
    l.nombrePuces = effectifLot(l.pucesTerrain ?? 0, l.pucesLabo ?? 0);

    const conservBrut = texte(brut.conservation);
    l.conservationLibelle = conservBrut;
    l.conservation = conservBrut ? (CONSERVATIONS[normaliserEntete(conservBrut)] ?? conservBrut) : null;
    if (conservBrut && !l.nombrePuces) {
      signaler(rn, 'avertissement', 'CONSERVATION_SANS_PUCE', `Conservation « ${conservBrut} » indiquée mais aucune puce comptée — pas de lot créé`, id);
    }

    lignes.push(l);
  });

  for (const [valeur, rns] of piegesInconnus) {
    signalerGroupe(rns, 'avertissement', 'PIEGE_INCONNU',
      `Piège « ${valeur} » non reconnu (BTS ou SH attendus) — enregistré « Piège à rongeurs »`);
  }

  // ── 2. Contrôles sur plusieurs lignes ──

  // 2a. Un rongeur = une ligne.
  const premiere = new Map();
  const repetes = new Map();
  for (const l of lignes) {
    if (!l.hote) continue;
    if (!premiere.has(l.hote)) premiere.set(l.hote, l.rn);
    else { if (!repetes.has(l.hote)) repetes.set(l.hote, []); repetes.get(l.hote).push(l.rn); }
  }
  for (const [h, rns] of repetes) {
    journal.push({ ligne: rns[0], idTerrain: h, niveau: 'erreur', code: 'DOUBLON',
      raison: `« ${h} » apparaît sur ${rns.length + 1} lignes (${compacterLignes([premiere.get(h), ...rns])}) — un rongeur = une ligne` });
    journal.resume.DOUBLON += rns.length - 1;
    for (const rn of rns) { collecteur.signaler(rn, 'erreur', 'DOUBLON', `« ${h} » déjà utilisé ligne ${premiere.get(h)}`); marquer(rn, 'erreur'); }
  }

  // 2b. Un sigle désigne un seul hameau (il devient le code de la localité).
  const hameauxParSigle = new Map();
  for (const l of lignes) {
    if (!l.sigle) continue;
    if (!hameauxParSigle.has(l.sigle)) hameauxParSigle.set(l.sigle, new Map());
    const k = (l.hameau ?? '').toLowerCase();
    if (!hameauxParSigle.get(l.sigle).has(k)) hameauxParSigle.get(l.sigle).set(k, []);
    hameauxParSigle.get(l.sigle).get(k).push(l.rn);
  }
  for (const [sigle, parHameau] of hameauxParSigle) {
    if (parHameau.size < 2) continue;
    signalerGroupe([...parHameau.values()].flat(), 'erreur', 'SIGLE_AMBIGU',
      `Le sigle ${sigle} désigne plusieurs hameaux (${[...parHameau.keys()].join(', ')})`);
  }

  // ── 3. Résolutions en base ──
  const accessibles = await getAccessibleProjetIds(req.user?.id, req.user?.role);

  const projets = new Map();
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
        : `Projet « ${p.nom} » inconnu — création réservée aux gestionnaires de données`, l.hote);
    }
  }

  // Campagnes → missions
  const datees = lignes.filter((l) => l.date && l.projetCode);
  const campagnes = regrouperCampagnes(datees.filter((l) => !l.missionFichier));
  const missions = new Map();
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
    const m = missions.get(l.ordreMission);
    m.missionnaires ??= new Set();
    l.missionnaires.forEach((n) => m.missionnaires.add(n));
  }
  for (const m of missions.values()) {
    const ex = await prisma.mission.findUnique({ where: { ordreMission: m.ordreMission }, select: { id: true, projetId: true } });
    m.id = ex?.id ?? null;
    m.projetIdExistant = ex?.projetId ?? null;
  }
  for (const l of datees) {
    const m = missions.get(l.ordreMission);
    const p = projets.get(l.projetCode);
    if (m.id && m.projetIdExistant !== (p.id ?? null)) {
      signaler(l.rn, 'erreur', 'MISSION_AUTRE_PROJET', `La mission « ${m.ordreMission} » existe déjà dans un autre projet`, l.hote);
    } else if (m.id && accessibles !== null && !accessibles.includes(m.projetIdExistant)) {
      signaler(l.rn, 'erreur', 'PROJET_INACCESSIBLE', `Mission « ${m.ordreMission} » hors de votre périmètre`, l.hote);
    }
  }

  // Missionnaires → dictionnaire Personnel
  const tousNoms = [...new Set([...missions.values()].flatMap((m) => [...(m.missionnaires ?? [])]))];
  let liens = { relies: new Map(), inconnus: [] };
  if (tousNoms.length) {
    const personnel = await prisma.personnel.findMany({ where: { actif: true }, select: { id: true, nom: true } });
    liens = relierPersonnel(tousNoms, personnel);
    if (liens.inconnus.length) {
      journal.push({ ligne: 0, idTerrain: null, niveau: 'avertissement', code: 'MISSIONNAIRE_INCONNU',
        raison: `Missionnaire(s) absent(s) du dictionnaire Personnel ou ambigu(s) : ${liens.inconnus.join(', ')} — `
              + 'noté(s) dans les observations de la mission, à relier ensuite depuis sa fiche' });
    }
  }

  // Rongeurs déjà en base (identifiant unique dans toute l'application)
  const ids = [...new Set(lignes.filter((l) => l.hote).map((l) => l.hote))];
  const existants = new Set();
  for (const lot of parLots(ids, TAILLE_LOT_IN)) {
    const r = await prisma.hote.findMany({ where: { idTerrain: { in: lot } }, select: { idTerrain: true } });
    r.forEach((h) => existants.add(h.idTerrain));
  }
  for (const l of lignes) {
    if (l.hote && existants.has(l.hote)) signaler(l.rn, 'erreur', 'DEJA_EN_BASE', `Le rongeur « ${l.hote} » existe déjà`, l.hote);
  }

  // Espèce du rongeur
  const cacheHote = new Map();
  for (const l of lignes) {
    if (!l.especeHote) continue;
    l.taxonomieHoteId = await resoudreTaxoHote(cacheHote, l.especeHote);
    if (!l.taxonomieHoteId) {
      signaler(l.rn, 'avertissement', 'ESPECE_HOTE_INTROUVABLE',
        `Espèce « ${l.especeHote} » absente du dictionnaire des hôtes — enregistré « ${HOTE_NON_IDENTIFIE} »`, l.hote);
    }
  }

  // Solutions de conservation
  const solutions = await prisma.solutionConservation.findMany({ where: { actif: true }, select: { id: true, nom: true } });
  const solutionParNom = new Map(solutions.map((s) => [s.nom.toLowerCase(), s.id]));
  for (const l of lignes) {
    if (!l.conservation || !l.nombrePuces) continue;
    l.solutionId = solutionParNom.get(l.conservation.toLowerCase()) ?? null;
    if (!l.solutionId) {
      if (!conservInconnues.has(l.conservationLibelle)) conservInconnues.set(l.conservationLibelle, []);
      conservInconnues.get(l.conservationLibelle).push(l.rn);
    }
  }
  for (const [valeur, rns] of conservInconnues) {
    signalerGroupe(rns, 'avertissement', 'CONSERVATION_INCONNUE',
      `Conservation « ${valeur} » absente du référentiel des solutions — notée sur le lot de puces`);
  }

  // ── 4. Verdict ──
  const valides = lignes.filter((l) => !parLigne.get(l.rn)?.erreur);
  const nbAvert = lignes.filter((l) => parLigne.has(l.rn) && !parLigne.get(l.rn).erreur).length;
  const porteurs = valides.filter((l) => l.nombrePuces > 0);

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
    campagnes: [...missions.values()]
      .filter((m) => valides.some((l) => l.ordreMission === m.ordreMission))
      .map((m) => {
        const ls = valides.filter((l) => l.ordreMission === m.ordreMission);
        return {
          ordreMission: m.ordreMission, existe: Boolean(m.id),
          debut: jour(m.debut), fin: jour(m.fin), region: m.region ?? null,
          hotes: ls.length,
          porteurs: ls.filter((l) => l.nombrePuces > 0).length,
          puces: ls.reduce((s, l) => s + l.nombrePuces, 0),
        };
      }),
    // Indice pulicidien brut (puces par rongeur capturé), pour contrôle visuel.
    puces: {
      hotes: valides.length,
      porteurs: porteurs.length,
      total: porteurs.reduce((s, l) => s + l.nombrePuces, 0),
    },
  };

  const plan = { lignes: valides, projets, missions, typeParCode, nocturnes, ordrePucesId: ordrePuces.id, liens };
  return { rapport, plan, collecteur, wb, ws, hMap: { ...entete.hMap, __position: position } };
}

// ── Écriture ──────────────────────────────────────────────────────────

/** Notes d'une méthode : emplacement, nuit, appât. */
function notesMethode(l) {
  return [
    l.emplacement && `Piège ${l.emplacement}`,
    l.nuit && `Nuit ${l.nuit}`,
    l.appat && `Appât : ${l.appat}`,
    l.codeMethode === CODE_METHODE_DEFAUT && l.piegeLibelle && `Type noté : ${l.piegeLibelle}`,
  ].filter(Boolean).join(' · ') || null;
}

/** Notes du lot de puces : comptages et conservation hors référentiel. */
function notesLot(l) {
  return [
    'Puces non identifiées : lot à trier au laboratoire',
    l.pucesTerrain !== null && `comptage terrain ${l.pucesTerrain}`,
    l.pucesLabo !== null && `comptage labo ${l.pucesLabo}`,
    l.conservation && !l.solutionId && `conservation : ${l.conservation}`,
  ].filter(Boolean).join(' — ');
}

async function ecrire(plan, { req, empreinte, force, debut, total }) {
  const { lignes, projets, missions, typeParCode, nocturnes, ordrePucesId, liens } = plan;
  const crees = { projets: [], missions: [], localites: [], methodes: 0, hotes: 0, lots: 0, puces: 0, agents: 0 };
  const userId = req.user.id;

  return prisma.$transaction(async (tx) => {
    const accessibles = await getAccessibleProjetIds(req.user?.id, req.user?.role);

    const projetId = new Map();
    for (const code of new Set(lignes.map((l) => l.projetCode))) {
      const p = projets.get(code);
      const logs = { push: (e) => { if (e.code === 'PROJET_CREE') crees.projets.push({ nom: p.nom }); } };
      const { projet } = await findOrCreateProjet(tx, p.nom, logs, accessibles);
      projetId.set(code, projet.id);
    }

    // Missions, et leurs missionnaires
    const missionId = new Map();
    for (const ordre of new Set(lignes.map((l) => l.ordreMission))) {
      const m = missions.get(ordre);
      const noms = [...(m.missionnaires ?? [])];
      const inconnus = noms.filter((n) => !liens.relies.has(n));
      let ex = await tx.mission.findUnique({ where: { ordreMission: ordre }, select: { id: true } });
      if (!ex) {
        ex = await tx.mission.create({
          data: {
            ordreMission: ordre, projetId: projetId.get(m.projetCode),
            dateDebut: m.debut, dateFin: m.fin,
            objet: `Capture de rongeurs et collecte de puces${m.region ? ` — ${m.region}` : ''} (mission créée par l'import Excel)`,
            observations: inconnus.length ? `Missionnaires non reliés au dictionnaire Personnel : ${inconnus.join(', ')}` : null,
          },
          select: { id: true },
        });
        crees.missions.push({ ordreMission: ordre });
      }
      missionId.set(ordre, ex.id);
      const agents = [...new Set(noms.map((n) => liens.relies.get(n)).filter(Boolean))];
      if (agents.length) {
        const r = await tx.missionAgent.createMany({
          data: agents.map((personnelId) => ({ missionId: ex.id, personnelId })),
          skipDuplicates: true,
        });
        crees.agents += r.count;
      }
    }

    // Localités : le hameau (ou à défaut le fokontany), codé par son sigle
    const localiteId = new Map();
    const parLocalite = new Map();
    for (const l of lignes) {
      const code = (l.sigle ? slug(l.sigle) : slug(`${l.commune ?? ''}_${l.fokontany}${l.hameau ? `_${l.hameau}` : ''}`)).slice(0, 50);
      l.localiteCode = code;
      l.localiteCle = `${l.ordreMission}|${code}`;
      if (!parLocalite.has(l.localiteCle)) parLocalite.set(l.localiteCle, []);
      parLocalite.get(l.localiteCle).push(l);
    }
    for (const [cle, ls] of parLocalite) {
      const l0 = ls[0];
      const mId = missionId.get(l0.ordreMission);
      let loc = await tx.localite.findFirst({ where: { missionId: mId, code: l0.localiteCode }, select: { id: true } });
      if (!loc) {
        const { lat, lon } = centre(ls);
        const nom = (l0.hameau ?? l0.fokontany).slice(0, 200);
        loc = await tx.localite.create({
          data: {
            missionId: mId, code: l0.localiteCode, nom,
            toponyme: l0.hameau ? l0.hameau.slice(0, 200) : null,
            region: l0.region, district: l0.district, commune: l0.commune, fokontany: l0.fokontany,
            latitude: lat, longitude: lon, altitudeM: altitudeMoyenne(ls),
          },
          select: { id: true },
        });
        crees.localites.push({ nom, mission: l0.ordreMission });
      }
      localiteId.set(cle, loc.id);
    }

    // Méthodes : un piège, une nuit. Numérotées dans leur localité.
    const methodeId = new Map();
    const parMethode = new Map();
    for (const l of lignes) {
      l.methodeCle = [l.localiteCle, jour(l.date), l.codeMethode, l.emplacement ?? `~${l.endroit ?? ''}|${l.lat ?? ''}|${l.lon ?? ''}`].join('|');
      if (!parMethode.has(l.methodeCle)) parMethode.set(l.methodeCle, []);
      parMethode.get(l.methodeCle).push(l);
    }
    const numeros = new Map();
    const cles = [...parMethode.keys()].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    for (const cle of cles) {
      const ls = parMethode.get(cle);
      const l0 = ls[0];
      const locId = localiteId.get(l0.localiteCle);
      const n = (numeros.get(locId) ?? 0) + 1;
      numeros.set(locId, n);
      const { lat, lon } = centre(ls);
      const m = await tx.methodeCollecte.create({
        data: {
          localiteId: locId, typeMethodeId: typeParCode.get(l0.codeMethode), numero: n,
          interieurExterieur: l0.endroit,
          // Piège posé le soir, relevé le matin de la date de la fiche.
          datePose: datePoseDe(l0.date, nocturnes.includes(l0.codeMethode)), dateReleve: l0.date,
          latitude: lat, longitude: lon, altitudeM: altitudeMoyenne(ls), notes: notesMethode(l0),
        },
        select: { id: true },
      });
      crees.methodes++;
      methodeId.set(cle, m.id);
    }

    // Hôtes
    let taxoNonIdentifie = null;
    const hoteId = new Map();
    for (const l of lignes) {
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
        data: {
          idTerrain: l.hote, methodeId: methodeId.get(l.methodeCle), taxonomieHoteId: taxo, sexe: l.sexe,
          poidsG: l.poidsG, teteCorpsMm: l.teteCorpsMm, queueMm: l.queueMm, oreilleMm: l.oreilleMm,
          pattePosterieure: l.pattePosterieure, dissection: l.dissection, notes: l.notesFichier,
        },
        select: { id: true },
      });
      hoteId.set(l.hote, h.id);
      crees.hotes++;
    }

    // Lots de puces
    const donnees = lignes.filter((l) => l.nombrePuces > 0).map((l) => ({
      idTerrain:    `${l.hote}${SUFFIXE_LOT}`,
      methodeId:    methodeId.get(l.methodeCle),
      localiteId:   localiteId.get(l.localiteCle),
      hoteId:       hoteId.get(l.hote),
      taxonomieId:  ordrePucesId,
      nombre:       l.nombrePuces,
      sexe:         'inconnu',
      stade:        'A',
      solutionId:   l.solutionId ?? null,
      dateCollecte: l.date,
      notes:        notesLot(l),
    }));
    for (const lot of parLots(donnees, TAILLE_LOT_INSERT)) {
      try {
        // Lot compté, pas identifié : sa détermination est l'ordre Siphonaptera.
        const crees = await tx.puce.createManyAndReturn({ data: lot, select: { id: true, taxonomieId: true } });
        await premieresDeterminations(tx, 'puce', crees, userId);
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(`Import annulé : ${messageErreurBdd(err, 'insertion puces')}`, err?.code === 'P2002' ? 409 : 500);
      }
    }
    crees.lots = donnees.length;
    crees.puces = donnees.reduce((s, d) => s + d.nombre, 0);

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
                       localites: crees.localites.length, methodes: crees.methodes, hotes: crees.hotes,
                       lotsPuces: crees.lots, puces: crees.puces },
        },
      })),
    });

    return { importes: lignes.length, crees };
  }, { timeout: TX_TIMEOUT_MS, maxWait: TX_MAXWAIT_MS });
}

function colonnesPour(position) {
  return (code) => [...new Set((CHAMPS_PAR_CODE[code] ?? []).map((c) => position[c]).filter(Boolean))];
}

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
    message: `${importes} rongeur(s) importé(s), ${crees.lots} lot(s) de puces (${crees.puces} puces)`,
    imported: importes,
    skipped: rapport.total - importes,
    total: rapport.total,
    dureeSec: Math.round((Date.now() - debut) / 100) / 10,
    crees: {
      projets: crees.projets, missions: crees.missions,
      localites: crees.localites.map((l) => ({ nom: l.nom, mission: l.mission })),
      hotes: crees.hotes, methodes: crees.methodes, lotsPuces: crees.lots, puces: crees.puces, agents: crees.agents,
    },
    resume: rapport.resume,
    colonnes: rapport.colonnes,
    logs: rapport.logs,
    logsTronques: rapport.logsTronques,
    campagnes: rapport.campagnes,
    puces: rapport.puces,
  }, analyse };
}

module.exports = {
  analyser, importer, colonnesPour,
  COLONNES, ENTITE_AUDIT, SUFFIXE_LOT,
  __test__: { separerNoms, relierPersonnel, effectifLot, entierPositif, notesLot, notesMethode, PIEGES, CONSERVATIONS },
};
