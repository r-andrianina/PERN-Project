// Import des rongeurs et de leurs puces (2026-12-09) : fonctions pures.
const { __test__: t, COLONNES } = require('../../src/services/importPuces');
const { createHote, updateHote } = require('../../src/schemas/hotes.schema');

describe('separerNoms', () => {
  it('découpe les missionnaires sur / , ; et « et »', () => {
    expect(t.separerNoms('Berthin/Lanto/Koloina/Rico')).toEqual(['Berthin', 'Lanto', 'Koloina', 'Rico']);
    expect(t.separerNoms('Berthin, Lanto et Rico')).toEqual(['Berthin', 'Lanto', 'Rico']);
    expect(t.separerNoms(null)).toEqual([]);
  });
});

describe('relierPersonnel', () => {
  const personnel = [
    { id: 1, nom: 'Rico Andriniaina RANDRENJARISON' },
    { id: 2, nom: 'Lanto RAKOTO' },
    { id: 3, nom: 'Lanto RABE' },
    { id: 4, nom: 'Mireille HARIMALALA' },
  ];
  it('relie un prénom présent dans une seule fiche, sans tenir compte des accents ni de la casse', () => {
    const { relies, inconnus } = t.relierPersonnel(['rico', 'Mireille', 'Berthin'], personnel);
    expect([...relies]).toEqual([['rico', 1], ['Mireille', 4]]);
    expect(inconnus).toEqual(['Berthin']);
  });
  it('ne relie pas un prénom ambigu', () => {
    expect(t.relierPersonnel(['Lanto'], personnel).inconnus).toEqual(['Lanto']);
  });
  it('préfère la correspondance exacte du nom complet', () => {
    expect([...t.relierPersonnel(['Lanto RABE'], personnel).relies]).toEqual([['Lanto RABE', 3]]);
  });
});

describe('effectif du lot de puces', () => {
  it('prend le comptage terrain, sinon celui du labo', () => {
    expect(t.effectifLot(3, 0)).toBe(3);
    expect(t.effectifLot(3, 5)).toBe(3);
    expect(t.effectifLot(0, 5)).toBe(5);
    expect(t.effectifLot(0, 0)).toBe(0);
  });
  it('refuse un nombre négatif ou décimal', () => {
    expect(t.entierPositif(-1).invalide).toBe(true);
    expect(t.entierPositif(2.5).invalide).toBe(true);
    expect(t.entierPositif('4')).toEqual({ valeur: 4, invalide: false });
    expect(t.entierPositif(null)).toEqual({ valeur: null, invalide: false });
  });
});

describe('vocabulaire', () => {
  it('BTS et SH (Sherman) ont chacun leur type de méthode', () => {
    expect(t.PIEGES.BTS).toBe('BTS');
    expect(t.PIEGES.SH).toBe('SHERMAN');
  });
  it('chaque alias n\'appartient qu\'à une colonne', () => {
    const alias = COLONNES.flatMap((c) => c.alias);
    expect(new Set(alias).size).toBe(alias.length);
  });
});

describe('schéma Hôte : biométrie', () => {
  const base = { methodeId: 1, taxonomieHoteId: 1 };
  it('accepte les mesures et garde la patte « 35+2 » en texte', () => {
    const d = createHote.parse({ ...base, poidsG: '90', queueMm: 184, pattePosterieure: '35+2', dissection: 'EX/T:30+10/VS-' });
    expect(d).toMatchObject({ poidsG: 90, queueMm: 184, pattePosterieure: '35+2', dissection: 'EX/T:30+10/VS-' });
  });
  it('vide une mesure avec une chaîne vide, refuse une mesure négative', () => {
    expect(updateHote.parse({ poidsG: '' })).toEqual({ poidsG: null });
    expect(createHote.safeParse({ ...base, oreilleMm: -2 }).success).toBe(false);
  });
  it('une mise à jour partielle ne réinjecte aucune mesure', () => {
    expect(updateHote.parse({ notes: 'x' })).toEqual({ notes: 'x' });
  });
});

describe('modèle Excel', () => {
  const { TEMPLATE_COLUMNS, LISTES_TEMPLATE } = require('../../src/controllers/importPuces.controller');
  const { outils } = require('../../src/services/importTiques');
  const reconnus = new Set(COLONNES.flatMap((c) => c.alias.map(outils.normaliserEntete)));
  it('chaque colonne du modèle est lue par l\'import', () => {
    for (const c of TEMPLATE_COLUMNS) expect(reconnus.has(outils.normaliserEntete(c.header)), c.header).toBe(true);
  });
  it('les colonnes obligatoires du modèle sont celles de l\'import', () => {
    const requisModele = TEMPLATE_COLUMNS.filter((c) => c.requis).map((c) => outils.normaliserEntete(c.header)).sort();
    const requisImport = COLONNES.filter((c) => c.requis).map((c) => c.alias[0]).sort();
    expect(requisModele).toEqual(requisImport);
  });
  it('les listes de choix portent sur des colonnes du modèle', () => {
    const entetes = TEMPLATE_COLUMNS.map((c) => c.header);
    for (const k of Object.keys(LISTES_TEMPLATE)) expect(entetes).toContain(k);
  });
});
