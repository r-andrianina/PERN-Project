// Règles pures de l'import des tiques (services/importTiques.js).

const { __test__: T, COLONNES } = require('../../src/services/importTiques');
const { TEMPLATE_COLUMNS, LISTES_TEMPLATE } = require('../../src/controllers/importTiques.controller');

const d = (s) => new Date(`${s}T00:00:00Z`);

describe('normaliserEntete', () => {
  it('ramène les variantes d\'en-tête à une forme unique', () => {
    expect(T.normaliserEntete('Date od collect')).toBe('DATE_OD_COLLECT');
    expect(T.normaliserEntete(' Région ')).toBe('REGION');
    expect(T.normaliserEntete('Status in the collection')).toBe('STATUS_IN_THE_COLLECTION');
  });
});

describe('texte / decimal / normaliserIdTube', () => {
  it('traite NA et assimilés comme vides, retire les espaces parasites', () => {
    expect(T.texte('NA')).toBeNull();
    expect(T.texte(' n/a ')).toBeNull();
    expect(T.texte('Mahabokely ')).toBe('Mahabokely');
    expect(T.texte('Belo  sur Tsiribihina')).toBe('Belo sur Tsiribihina');
  });
  it('lit les coordonnées en nombre ou en texte, virgule comprise', () => {
    expect(T.decimal(44.36)).toEqual({ valeur: 44.36, invalide: false });
    expect(T.decimal('-20.3131529')).toEqual({ valeur: -20.3131529, invalide: false });
    expect(T.decimal('-20,31')).toEqual({ valeur: -20.31, invalide: false });
    expect(T.decimal('NA')).toEqual({ valeur: null, invalide: false });
    expect(T.decimal('vingt')).toEqual({ valeur: null, invalide: true });
  });
  it('normalise l\'identifiant de tube', () => {
    expect(T.normaliserIdTube(' TAR  96 bis')).toBe('TAR 96 BIS');
  });
});

describe('regrouperCampagnes', () => {
  const l = (rn, date, region = 'Menabe', projetCode = 'AFRICAM') => ({ rn, date: d(date), region, projetCode });

  it('coupe une campagne au-delà de 20 jours d\'écart', () => {
    const c = T.regrouperCampagnes([
      l(2, '2023-08-04'), l(3, '2023-08-07'), l(4, '2023-09-06'), l(5, '2024-03-12'), l(6, '2024-03-23'),
    ]);
    expect(c.get(2).ordreMission).toBe('AFRICAM-MENABE-2023-08');
    expect(c.get(3)).toBe(c.get(2));
    expect(c.get(4).ordreMission).toBe('AFRICAM-MENABE-2023-09');
    expect(c.get(5).ordreMission).toBe('AFRICAM-MENABE-2024-03');
    expect(c.get(6)).toBe(c.get(5));
    expect(c.get(5).fin.toISOString().slice(0, 10)).toBe('2024-03-23');
  });

  it('sépare les régions, même aux mêmes dates', () => {
    const c = T.regrouperCampagnes([l(2, '2024-03-12', 'Menabe'), l(3, '2024-03-12', 'Vatovavy')]);
    expect(c.get(2).ordreMission).not.toBe(c.get(3).ordreMission);
  });

  it('ne dépend pas de l\'ordre des lignes', () => {
    const c = T.regrouperCampagnes([l(2, '2024-03-20'), l(3, '2024-03-12')]);
    expect(c.get(2)).toBe(c.get(3));
    expect(c.get(2).debut.toISOString().slice(0, 10)).toBe('2024-03-12');
  });
});

describe('Modèle Excel', () => {
  const aliasConnus = new Set(COLONNES.flatMap((c) => c.alias.map(T.normaliserEntete)));

  it('chaque en-tête du modèle est reconnu par l\'import', () => {
    for (const { header } of TEMPLATE_COLUMNS) {
      expect(aliasConnus.has(T.normaliserEntete(header)), header).toBe(true);
    }
  });

  it('chaque valeur des listes de choix est acceptée par l\'import', () => {
    const tables = {
      'Tick stage': T.STADES, 'Tick sex': { ...T.SEXES, NA: 'inconnu' },
      'Blood feeding': T.GORGEMENTS, 'Status in the collection': T.STATUTS,
    };
    for (const [col, valeurs] of Object.entries(LISTES_TEMPLATE)) {
      for (const v of valeurs) expect(tables[col][T.normaliserEntete(v)], `${col} : ${v}`).toBeDefined();
    }
  });
});
