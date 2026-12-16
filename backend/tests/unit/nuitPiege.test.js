// Dates d'une méthode de collecte (utils/nuitPiege.js, 2026-12-10).
const { jourUTC, datePoseDe, datesMethode } = require('../../src/utils/nuitPiege');

describe('datePoseDe — piège de nuit', () => {
  // Contexte (2026-09-16) : la date du fichier IPM (DATE_OF_COLLECTION) est le
  // matin où le piège a été RELEVÉ. Elle alimente dateReleve, et la pose est
  // déduite à J-1. Auparavant c'était l'inverse — la date allait dans datePose
  // et le relevé était déduit à J+1 — ce qui datait toute la base d’un jour
  // trop tard. Inverser ce sens à nouveau ferait échouer la recherche de
  // méthode existante et dupliquerait chaque méthode à l'import.
  const veille = (s) => datePoseDe(new Date(s), true).toISOString().slice(0, 10);

  it('renvoie la veille du relevé', () => {
    expect(veille('2026-02-24T00:00:00Z')).toBe('2026-02-23');
  });

  it('traverse un début de mois', () => {
    expect(veille('2026-03-01T00:00:00Z')).toBe('2026-02-28');
  });

  it('traverse un début d’année', () => {
    expect(veille('2026-01-01T00:00:00Z')).toBe('2025-12-31');
  });

  it('gère le 29 février d’une année bissextile', () => {
    expect(veille('2024-03-01T00:00:00Z')).toBe('2024-02-29');
  });

  it('travaille en UTC — une date proche de minuit ne dérive pas d’un jour', () => {
    // Le serveur peut tourner sur un fuseau décalé (UTC+3 à Madagascar) :
    // setDate/getDate en heure locale décalerait le résultat d’un jour.
    expect(veille('2026-05-20T23:59:59Z')).toBe('2026-05-19');
    expect(veille('2026-05-20T00:00:00Z')).toBe('2026-05-19');
  });

  it('ne renvoie rien sans date de relevé', () => {
    expect(datePoseDe(null, true)).toBeNull();
    expect(datePoseDe(undefined, true)).toBeNull();
  });

  it('ne modifie pas la date reçue', () => {
    const d = new Date('2026-02-24T00:00:00Z');
    datePoseDe(d, true);
    expect(d.toISOString().slice(0, 10)).toBe('2026-02-24');
  });

  it('pose et relevé encadrent exactement une nuit', () => {
    const releve = new Date('2026-02-24T00:00:00Z');
    const pose   = datePoseDe(releve, true);
    expect((releve - pose) / 86400000).toBe(1);
  });
});

describe('datePoseDe — collecte ponctuelle', () => {
  it('pose = jour même de la collecte', () => {
    expect(datePoseDe('2026-02-24', false).toISOString().slice(0, 10)).toBe('2026-02-24');
  });
  it('sans date de collecte, pas de date de pose', () => {
    expect(datePoseDe(null, true)).toBeNull();
    expect(datePoseDe('', false)).toBeNull();
  });
});

describe('jourUTC', () => {
  it('ramène une date à minuit UTC et ignore l’heure', () => {
    expect(jourUTC('2026-02-24T18:30').toISOString()).toBe('2026-02-24T00:00:00.000Z');
    expect(jourUTC(new Date('2026-02-24T23:59:59Z')).toISOString()).toBe('2026-02-24T00:00:00.000Z');
  });
  it('refuse une date invalide', () => {
    expect(jourUTC('pas une date')).toBeNull();
  });
});

describe('datesMethode', () => {
  it('donne relève et pose prêtes à écrire', () => {
    const d = datesMethode('2026-03-01', true);
    expect(d.dateReleve.toISOString().slice(0, 10)).toBe('2026-03-01');
    expect(d.datePose.toISOString().slice(0, 10)).toBe('2026-02-28');
  });
  it('sans date, les deux sont nulles (méthode planifiée)', () => {
    expect(datesMethode(null, true)).toEqual({ dateReleve: null, datePose: null });
  });
});
