import { describe, it, expect } from 'vitest';
import { erreursMotDePasse, urlDuLien } from './motDePasse';

describe('erreursMotDePasse', () => {
  it('accepte un mot de passe conforme', () => {
    expect(erreursMotDePasse('Moustique2026')).toEqual([]);
  });
  it('signale chaque règle manquante', () => {
    expect(erreursMotDePasse('')).toEqual(['longueur', 'lettre', 'chiffre']);
    expect(erreursMotDePasse('abcdefghij')).toEqual(['chiffre']);
    expect(erreursMotDePasse('1234567890')).toEqual(['lettre']);
    expect(erreursMotDePasse('abc123')).toEqual(['longueur']);
  });
});

describe('urlDuLien', () => {
  it('met le code dans le fragment, jamais dans la requête', () => {
    expect(urlDuLien('AbC-_123', 'https://sm.exemple.mg')).toBe('https://sm.exemple.mg/mot-de-passe#AbC-_123');
  });
});
