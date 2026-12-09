// Format d'export VectorGrid (provisoire, 2026-12-08) : chaque méthode du
// référentiel doit sortir sous une valeur que l'import relit — sinon le
// fichier exporté ne se réimporterait pas.
import { describe, it, expect } from 'vitest';
const { COLLECTION_METHOD, normalizeKey } = require('../../src/utils/importMappings');
const vectorgrid = require('../../src/exports/formats/vectorgrid');
const { methodeFichier } = require('../../src/exports/formats/vocabulaire');


describe('Formats projet — méthodes de collecte', () => {
  const codes = [...new Set(Object.values(COLLECTION_METHOD))];

  it.each(codes)('%s sort sous une valeur que l\'import ramène au même code', (code) => {
    const valeur = methodeFichier(code);
    expect(COLLECTION_METHOD[normalizeKey(valeur)]).toBe(code);
  });

  it('vide si la méthode est absente', () => {
    expect(methodeFichier(null)).toBe('');
  });
});

const { FORMATS } = require('../../src/exports/formats');

describe.each([...FORMATS.keys()])('Format %s — description', (code) => {
  const format = FORMATS.get(code);
  it('en-têtes uniques et chaque colonne a une fonction de valeur', () => {
    const entetes = format.colonnes.map((c) => c.header);
    expect(new Set(entetes).size).toBe(entetes.length);
    format.colonnes.forEach((c) => expect(typeof c.valeur).toBe('function'));
  });
});
