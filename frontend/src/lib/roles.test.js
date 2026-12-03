import { describe, it, expect } from 'vitest';
import { hasMinRole, canBypass, hydrateRbac, getRoleLevels, peut, getRolesAttribuables } from './roles';

describe('lib/roles', () => {
  it('hasMinRole respecte la hiérarchie (repli statique)', () => {
    expect(hasMinRole('admin', 'chercheur')).toBe(true);
    expect(hasMinRole('chercheur', 'chercheur')).toBe(true);
    expect(hasMinRole('lecteur', 'chercheur')).toBe(false);
  });

  it('superviseur ≥ chercheur (régression du bug de blocage superviseur)', () => {
    expect(hasMinRole('superviseur', 'chercheur')).toBe(true);
    expect(hasMinRole('superviseur', 'admin')).toBe(false);
  });

  // 2026-12-03 : le gestionnaire de données (code chercheur) voit tout.
  it('canBypass = administrateur et gestionnaires', () => {
    expect(canBypass('admin')).toBe(true);
    expect(canBypass('superviseur')).toBe(true);
    expect(canBypass('chercheur')).toBe(true);
    expect(canBypass('technicien')).toBe(false);
    expect(canBypass('lecteur')).toBe(false);
  });

  it('peut() suit la matrice de repli, alignée sur le serveur', () => {
    expect(peut('lecteur', 'donnees.exporter')).toBe(false);
    expect(peut('lecteur', 'donnees.explorer')).toBe(false);
    expect(peut('technicien', 'specimens.saisir')).toBe(true);
    expect(peut('technicien', 'donnees.importer')).toBe(false);
    expect(peut('technicien', 'donnees.exporter')).toBe(false);
    expect(peut('chercheur', 'donnees.exporter')).toBe(true);
    expect(peut('chercheur', 'donnees.supprimer')).toBe(false);
    expect(peut('superviseur', 'dictionnaire.gerer')).toBe(true);
    expect(peut('admin', 'administration')).toBe(true);
    expect(peut('admin', 'permission-inconnue')).toBe(false);
    expect(peut(undefined, 'specimens.saisir')).toBe(false);
  });

  it('ne propose plus le rôle superviseur', () => {
    expect(getRolesAttribuables()).toEqual(['admin', 'chercheur', 'technicien', 'lecteur']);
  });

  it('hydrateRbac remplace niveaux et permissions depuis le backend (F2)', () => {
    hydrateRbac({
      roleLevels:  { lecteur: 1, technicien: 2, chercheur: 3, superviseur: 4, admin: 5 },
      bypassRoles: ['admin', 'superviseur', 'chercheur'],
      permissions: { 'donnees.exporter': ['admin'] },
    });
    expect(getRoleLevels().admin).toBe(5);
    expect(hasMinRole('superviseur', 'chercheur')).toBe(true);
    expect(peut('chercheur', 'donnees.exporter')).toBe(false);
    expect(peut('admin', 'donnees.exporter')).toBe(true);
  });

  it('hydrateRbac ignore une config vide (valeurs courantes conservées)', () => {
    hydrateRbac({});
    expect(hasMinRole('admin', 'lecteur')).toBe(true);
    expect(canBypass('admin')).toBe(true);
  });
});
