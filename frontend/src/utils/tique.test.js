import { describe, it, expect } from 'vitest';
import { reglesTique, optionsPartiesCorps, modeHote, PARTIES_CORPS } from './tique';

describe('reglesTique', () => {
  it('force le sexe à « inconnu » sur une larve ou une nymphe', () => {
    expect(reglesTique({ stade: 'N', sexe: 'F', gorge: 'G' })).toEqual({ sexeBloque: true, sexe: 'inconnu', maleGorge: false });
    expect(reglesTique({ stade: 'L', sexe: 'M', gorge: 'G' }).sexe).toBe('inconnu');
  });

  it('laisse le sexe libre sur un adulte ou un stade non renseigné', () => {
    expect(reglesTique({ stade: 'A', sexe: 'F', gorge: 'N' }).sexeBloque).toBe(false);
    expect(reglesTique({ stade: '', sexe: 'M', gorge: 'N' }).sexe).toBe('M');
  });

  it('signale un mâle adulte gorgé sans le bloquer', () => {
    expect(reglesTique({ stade: 'A', sexe: 'M', gorge: 'G' }).maleGorge).toBe(true);
    expect(reglesTique({ stade: 'A', sexe: 'M', gorge: 'PG' }).maleGorge).toBe(false);
    expect(reglesTique({ stade: 'A', sexe: 'F', gorge: 'G' }).maleGorge).toBe(false);
  });
});

describe('optionsPartiesCorps', () => {
  const t = (k) => k;
  it('propose la liste complète', () => {
    expect(optionsPartiesCorps(t).map((o) => o.value)).toEqual(PARTIES_CORPS.map((p) => p.value));
  });
  it('garde visible une ancienne valeur saisie en texte libre', () => {
    const opts = optionsPartiesCorps(t, 'derrière l\'oreille');
    expect(opts.at(-1)).toEqual({ value: 'derrière l\'oreille', label: 'derrière l\'oreille' });
    expect(optionsPartiesCorps(t, 'Fanon')).toHaveLength(PARTIES_CORPS.length);
  });
});

describe('modeHote', () => {
  const m = (code) => ({ typeMethode: { code } });
  it('distingue collecte sur hôte, en quête et le reste', () => {
    expect(modeHote(m('PRISE-HOTE'))).toBe('sur');
    expect(modeHote(m('DRAGGING'))).toBe('sans');
    expect(modeHote(m('CDC'))).toBe('neutre');
    expect(modeHote(null)).toBe('neutre');
  });
});
