import { describe, it, expect, beforeEach } from 'vitest';
import useLangStore from '../store/languageStore';

import {
  formatGorgement, formatGorgementTique, GORGEMENT_LABELS,
  GORGEMENT_OPTIONS, GORGEMENT_CODES_MOUSTIQUE, GORGEMENT_OPTIONS_TIQUE,
} from './gorgement';

// Libellés traduits (2026-12-03) : les attentes ci-dessous sont en français.
beforeEach(() => useLangStore.getState().setLang('fr'));

describe('utils/gorgement', () => {
  it('formatGorgement traduit chaque code SOP connu (N/G/Gr/SGr/NC)', () => {
    expect(formatGorgement('N')).toBe('Non gorgé');
    expect(formatGorgement('G')).toBe('Gorgé');
    expect(formatGorgement('Gr')).toBe('Gravide');
    expect(formatGorgement('SGr')).toBe('Semi-gravide');
    expect(formatGorgement('NC')).toBe('Non collecté');
  });

  it('formatGorgement retourne le code brut si inconnu', () => {
    expect(formatGorgement('X')).toBe('X');
  });

  it('formatGorgement retourne "—" si aucun code', () => {
    expect(formatGorgement(null)).toBe('—');
    expect(formatGorgement(undefined)).toBe('—');
  });

  it('chaque option moustique a un libellé (pas de désynchronisation)', () => {
    expect(GORGEMENT_OPTIONS.map((o) => o.value)).toEqual(GORGEMENT_CODES_MOUSTIQUE);
    for (const o of GORGEMENT_OPTIONS) expect(o.label).toBe(GORGEMENT_LABELS[o.value]);
  });

  it('les options tiques ignorent gravide et commencent par « non renseigné »', () => {
    expect(GORGEMENT_OPTIONS_TIQUE.map((o) => o.value)).toEqual(['NC', 'N', 'PG', 'G']);
    expect(GORGEMENT_OPTIONS_TIQUE.every((o) => o.label)).toBe(true);
  });

  it('formatGorgementTique affiche aussi les anciennes valeurs', () => {
    expect(formatGorgementTique('PG')).toBe('Partiellement gorgée');
    expect(formatGorgementTique('NC')).toBe('Non renseigné');
    expect(formatGorgementTique('Gr')).toBe('Gravide');
  });
});

describe('utils/gorgement — anglais', () => {
  it('suit la langue de l’interface', () => {
    useLangStore.getState().setLang('en');
    expect(formatGorgement('G')).toBe('Blood-fed');
    expect(formatGorgementTique('PG')).toBe('Partially engorged');
    expect(GORGEMENT_OPTIONS_TIQUE[0].label).toBe('Not recorded');
  });
});
