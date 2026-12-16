// backend/src/utils/importLignesACorriger.js
//
// Fichier Excel des lignes à corriger, produit à partir de l'analyse d'un import.
//
// L'utilisateur ne corrige pas à l'écran : il télécharge un classeur qui ne
// contient QUE les lignes refusées, avec les cellules fautives surlignées et
// commentées, le corrige dans Excel et le réimporte. Le flux visé :
//
//   1. analyser le fichier d'origine, importer les lignes valides ;
//   2. télécharger « <fichier>_a_corriger.xlsx » ;
//   3. corriger dans Excel, réimporter ce fichier.
//
// Seules les lignes en ERREUR y figurent : une ligne qui n'a qu'un
// avertissement est importée avec le fichier d'origine, la remettre ici la
// ferait refuser au réimport comme doublon. Ses avertissements restent visibles
// dans le rapport à l'écran.
//
// Le fichier garde les en-têtes, l'ordre des colonnes et les feuilles annexes
// du fichier d'origine (la feuille GPS des repères de pièges est lue par
// l'import) : il se réimporte tel quel. Les deux colonnes ajoutées à droite
// (LIGNE_ORIGINE, PROBLEMES) sont inconnues de l'import, qui les ignore.

const {
  FIELD_COLUMNS, canonicalHeader, cellValue,
} = require('./importMappings');

const COL_LIGNE     = 'LIGNE_ORIGINE';
const COL_PROBLEMES = 'PROBLEMES';

// Couleurs Excel (ARGB), celles de la mise en forme conditionnelle standard
// d'Excel : un utilisateur les reconnaît sans légende.
const STYLE = {
  erreur:        { fond: 'FFFFC7CE', texte: 'FF9C0006' },
  avertissement: { fond: 'FFFFEB9C', texte: 'FF9C5700' },
};

// ── Codes du rapport → champs fautifs ─────────────────────────────
// Clés de FIELD_COLUMNS, pas des noms de colonnes : le nom réel dépend du
// fichier (SERIES ou son repli COLLECTOR_SAMPLE_ID) et se résout ligne par ligne.
// Un code absent d'ici (ERREUR_LIGNE…) reste listé dans PROBLEMES, sans
// cellule surlignée.
// ⚠ Tout nouveau code d'erreur de validateMoustiques doit être ajouté ici.
const CHAMPS_PAR_CODE = {
  MISSION_MANQUANTE:        ['ordreMission'],
  TAXONOMIE_INTROUVABLE:    ['nomScientifique', 'genre', 'espece'],
  TAXO_NIVEAU_GENRE:        ['nomScientifique', 'genre', 'espece'],
  TAXO_COMPLEXE_INCONNU:    ['nomScientifique', 'genre', 'espece'],
  TAXO_SOURCES_DIVERGENTES: ['nomScientifique', 'genre'],
  VALEUR_TRONQUEE:          ['idTerrain'],
  ACCES_REFUSE:             ['projet'],
  DOUBLON:                  ['idTerrain'],
  TYPE_METHODE_INTROUVABLE: ['methode'],
  METHODE_MATCHEE_FUZZY:    ['methode'],
  NOMBRE_INVALIDE:          ['nombre'],
  POSITION_PIEGE_INVALIDE:  ['interieurExterieur'],
  PARITE_INVALIDE:          ['parite'],
  PARITE_HORS_FEMELLE:      ['parite', 'sexe'],
  TRANCHE_HORAIRE_INVALIDE: ['trancheHoraire'],
  POSITION_INSUFFISANTE:    ['container', 'nombre'],
  POSITION_OCCUPEE:         ['container', 'position'],
  DATE_MANQUANTE:           ['dateCollecte'],
  TUBE_HORS_PROTOCOLE:      ['container', 'position'],
};

/**
 * Index de colonne (1-based) qui porte un champ dans CETTE ligne : la première
 * colonne du repli qui a une valeur, sinon la première présente dans le
 * fichier. null si le fichier n'a aucune colonne pour ce champ.
 */
function colonneDuChamp(champ, row, hMap) {
  const presents = (FIELD_COLUMNS[champ] ?? [])
    .map((a) => canonicalHeader(a))
    .filter((c) => hMap[c]);
  const avecValeur = presents.find((c) => cellValue(row, hMap, c) !== null);
  const choisi = avecValeur ?? presents[0];
  return choisi ? hMap[choisi] : null;
}

/** Index des colonnes à surligner pour un code. */
function colonnesDuCode(code, row, hMap) {
  const champs = CHAMPS_PAR_CODE[code] ?? [];
  return [...new Set(champs.map((c) => colonneDuChamp(c, row, hMap)).filter(Boolean))];
}

/**
 * Collecteur des lignes à problème, rempli pendant l'analyse.
 *
 * Tenu À CÔTÉ du journal du rapport et non dérivé de lui : le journal est
 * tronqué au-delà de MAX_LOGS, et certains messages y sont groupés (un doublon
 * répété sur 209 lignes = un message), alors qu'il faut ici chaque ligne.
 * Une info (split de plaque, espèce non déterminée) n'est pas retenue.
 */
function nouveauCollecteur() {
  const parLigne = new Map(); // rn -> { problemes: [], erreur: bool }

  return {
    signaler(rn, niveau, code, raison) {
      if (niveau !== 'erreur' && niveau !== 'avertissement') return;
      if (!Number.isInteger(rn) || rn < 2) return;
      if (!parLigne.has(rn)) parLigne.set(rn, { problemes: [], erreur: false });
      const l = parLigne.get(rn);
      l.problemes.push({ niveau, code, raison });
      if (niveau === 'erreur') l.erreur = true;
    },

    /** Numéros des lignes refusées, triés. */
    lignesEnErreur() {
      return [...parLigne.keys()].filter((rn) => parLigne.get(rn).erreur).sort((a, b) => a - b);
    },

    problemesDe(rn) {
      return parLigne.get(rn)?.problemes ?? [];
    },
  };
}

/**
 * Valeur d'une cellule recopiable telle quelle. Une formule ne l'est pas : elle
 * pointe vers des lignes qui n'existent plus dans le fichier réduit — on garde
 * le résultat calculé par Excel.
 */
function valeurRecopiable(v) {
  if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v)) {
    return v.result ?? null;
  }
  return v;
}

/**
 * Réduit le classeur d'origine, EN PLACE, aux seules lignes refusées, avec les
 * cellules fautives surlignées et commentées.
 *
 * On modifie le classeur chargé plutôt que d'en construire un neuf : feuilles
 * annexes, largeurs de colonnes, listes de choix et formats du modèle IPM sont
 * ainsi conservés sans avoir à les recopier un par un.
 *
 * @param {object} ws          1re feuille du classeur (les données)
 * @param {object} hMap        header map de la feuille
 * @param {object} collecteur  rempli par l'analyse
 * @param {Function} [colonnesPour] (code, row, hMap) → numéros de colonnes à
 *   surligner. Par défaut, la table des colonnes moustiques ; l'import des
 *   tiques (2026-12-02) fournit la sienne, ses en-têtes étant différents.
 * @returns {number} nombre de lignes écrites
 */
function reduireAuxLignesACorriger(ws, hMap, collecteur, colonnesPour = colonnesDuCode) {
  const lignes = collecteur.lignesEnErreur();
  const entete = ws.getRow(1);
  const nbCol  = Math.max(ws.columnCount, entete.cellCount);
  // Fichier déjà passé par ici (2e tour de corrections) : on réutilise ses
  // colonnes au lieu d'en ajouter deux nouvelles, et LIGNE_ORIGINE garde le
  // numéro de ligne du tout premier fichier.
  let suivante = nbCol + 1;
  const colLigne     = hMap[COL_LIGNE] ?? suivante++;
  const colProblemes = hMap[COL_PROBLEMES] ?? suivante++;
  const derniere     = Math.max(nbCol, colLigne, colProblemes);

  // 1. Instantané des lignes retenues AVANT de toucher à la feuille : la
  //    suppression des lignes invalide les objets Row existants.
  const instantanes = lignes.map((rn) => {
    const row = ws.getRow(rn);
    const cellules = [];
    for (let c = 1; c <= nbCol; c++) {
      const cell = row.getCell(c);
      cellules.push({ valeur: valeurRecopiable(cell.value), style: { ...cell.style } });
    }
    // Surlignage : une cellule prend le niveau le plus grave qui la désigne.
    const parCol = new Map();
    for (const p of collecteur.problemesDe(rn)) {
      for (const c of colonnesPour(p.code, row, hMap)) {
        const d = parCol.get(c) ?? { niveau: p.niveau, raisons: [] };
        if (p.niveau === 'erreur') d.niveau = 'erreur';
        d.raisons.push(p.raison);
        parCol.set(c, d);
      }
    }
    return { rn, cellules, parCol, problemes: collecteur.problemesDe(rn) };
  });

  // 2. On vide les lignes de données, puis on réécrit les seules retenues.
  //    Pas de spliceRows : sur un classeur CHARGÉ (et non construit en
  //    mémoire), ExcelJS 4.4 n'y supprime rien — constaté le 2026-12-01.
  //    Une ligne vidée n'a plus de valeur : eachRow, donc l'import, la saute.
  for (let r = 2; r <= ws.rowCount; r++) {
    ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
      cell.value = null;
      cell.style = {};
    });
  }

  entete.getCell(colLigne).value     = COL_LIGNE;
  entete.getCell(colProblemes).value = COL_PROBLEMES;
  for (const c of [colLigne, colProblemes]) {
    entete.getCell(c).style = { ...entete.getCell(1).style };
    entete.getCell(c).font  = { ...(entete.getCell(1).font ?? {}), bold: true };
  }

  instantanes.forEach((snap, i) => {
    const row = ws.getRow(i + 2);
    snap.cellules.forEach(({ valeur, style }, idx) => {
      const cell = row.getCell(idx + 1);
      cell.value = valeur;
      cell.style = style;
    });
    for (const [c, { niveau, raisons }] of snap.parCol) {
      const cell = row.getCell(c);
      const s = STYLE[niveau];
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: s.fond } };
      cell.font = { ...(cell.font ?? {}), color: { argb: s.texte }, bold: true };
      cell.note = [...new Set(raisons)].join('\n');
    }
    const cellL = row.getCell(colLigne);
    if (cellL.value === null || cellL.value === undefined || cellL.value === '') cellL.value = snap.rn;
    const texte = snap.problemes
      .map((p) => `${p.niveau === 'erreur' ? '✖' : '⚠'} ${p.code} : ${p.raison}`)
      .join('\n');
    const cellP = row.getCell(colProblemes);
    cellP.value = texte;
    cellP.alignment = { wrapText: true, vertical: 'top' };
    cellP.font = { color: { argb: STYLE.erreur.texte } };
    row.commit?.();
  });

  ws.getColumn(colLigne).width     = 14;
  ws.getColumn(colProblemes).width = 70;
  // En-tête figé + filtre : le fichier est fait pour être parcouru.
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: derniere } };

  return instantanes.length;
}

/** Nom proposé au téléchargement. */
function nomFichierACorriger(original) {
  const base = String(original ?? 'import').replace(/\.xlsx$/i, '') || 'import';
  return `${base}_a_corriger.xlsx`;
}

module.exports = {
  nouveauCollecteur, reduireAuxLignesACorriger, nomFichierACorriger,
  CHAMPS_PAR_CODE, COL_LIGNE, COL_PROBLEMES,
  __test__: { colonnesDuCode, valeurRecopiable },
};
