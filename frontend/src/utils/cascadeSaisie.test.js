import { describe, it, expect, beforeEach } from 'vitest';
import { libelleMission, lireDerniereSaisie, retenirDerniereSaisie } from './cascadeSaisie';

describe('libelleMission', () => {
  it('n\'ajoute pas le code projet s\'il est déjà dans l\'ordre de mission', () => {
    const l = libelleMission({ ordreMission: 'AFRICAM-MENABE-2024-09', projet: { code: 'AFRICAM' }, dateDebut: '2024-09-20' });
    expect(l.startsWith('AFRICAM-MENABE-2024-09 · ')).toBe(true);
    expect(l.match(/AFRICAM/g)).toHaveLength(1);
  });

  it('ajoute le code projet et la période sinon', () => {
    const l = libelleMission({ ordreMission: '2026_0035', projet: { code: 'PALU' }, dateDebut: '2026-03-01', dateFin: '2026-04-02' });
    expect(l).toMatch(/^2026_0035 · PALU · .+ – .+$/);
  });

  it('se contente de l\'ordre de mission sans autre information', () => {
    expect(libelleMission({ ordreMission: 'OM-1' })).toBe('OM-1');
  });
});

describe('dernière saisie', () => {
  beforeEach(() => localStorage.clear());

  it('retient et relit par type de spécimen', () => {
    retenirDerniereSaisie('tique', { missionId: 4, localiteId: 9 });
    expect(lireDerniereSaisie('tique')).toEqual({ missionId: '4', localiteId: '9' });
    expect(lireDerniereSaisie('moustique')).toBeNull();
  });

  it('ignore un contenu illisible et l\'absence de type', () => {
    localStorage.setItem('sm.saisie.tique', '{oups');
    expect(lireDerniereSaisie('tique')).toBeNull();
    retenirDerniereSaisie(undefined, { missionId: 1 });
    expect(lireDerniereSaisie(undefined)).toBeNull();
  });
});
