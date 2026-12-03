import { describe, it, expect } from 'vitest';
import { normaliserCoord, erreurCoord } from './coordonnees';

describe('normaliserCoord', () => {
  it('accepte la virgule décimale française', () => {
    expect(normaliserCoord('-18,9137')).toBe('-18.9137');
  });
  it('retire les espaces d\'un copier-coller', () => {
    expect(normaliserCoord(' 47.5361 ')).toBe('47.5361');
  });
  it('laisse une saisie en cours telle quelle', () => {
    expect(normaliserCoord('-')).toBe('-');
    expect(normaliserCoord('')).toBe('');
  });
});

describe('erreurCoord', () => {
  it('vide = pas d\'erreur (position facultative)', () => {
    expect(erreurCoord('', 90)).toBe(false);
    expect(erreurCoord(null, 90)).toBe(false);
  });
  it('accepte une coordonnée valide', () => {
    expect(erreurCoord('-18.9137', 90)).toBe(false);
    expect(erreurCoord('47', 180)).toBe(false);
  });
  it('refuse le texte, une saisie incomplète et le hors bornes', () => {
    expect(erreurCoord('abc', 90)).toBe(true);
    expect(erreurCoord('-18.', 90)).toBe(true);
    expect(erreurCoord('91', 90)).toBe(true);
    expect(erreurCoord('-181', 180)).toBe(true);
  });
});
