// Tests de la source de vérité RBAC (F2).
const { ROLE_ORDER, ROLE_LEVELS, ROLES_ATTRIBUABLES, BYPASS_ROLES, PERMISSIONS, peut, SPECIMEN_TYPES, DEFAULT_SPECIMEN_ACCESS } = require('../../src/config/rbac');

describe('config/rbac', () => {
  it('dérive les niveaux depuis l\'ordre (lecteur = 1)', () => {
    expect(ROLE_LEVELS.lecteur).toBe(1);
    expect(ROLE_LEVELS.admin).toBe(ROLE_ORDER.length);
  });

  it('respecte la hiérarchie admin > superviseur > chercheur > technicien > lecteur', () => {
    expect(ROLE_LEVELS.admin).toBeGreaterThan(ROLE_LEVELS.superviseur);
    expect(ROLE_LEVELS.superviseur).toBeGreaterThan(ROLE_LEVELS.chercheur);
    expect(ROLE_LEVELS.chercheur).toBeGreaterThan(ROLE_LEVELS.technicien);
    expect(ROLE_LEVELS.technicien).toBeGreaterThan(ROLE_LEVELS.lecteur);
  });

  it('inclut le superviseur (régression du bug de blocage superviseur)', () => {
    expect(ROLE_ORDER).toContain('superviseur');
    expect(ROLE_LEVELS.superviseur).toBeDefined();
  });

  // 2026-12-03 : le gestionnaire de données (code chercheur) suit toutes les
  // missions ; l'opérateur de saisie et le visiteur restent cloisonnés.
  it('bypass = administrateur et gestionnaires (dont l’ancien superviseur)', () => {
    expect([...BYPASS_ROLES].sort()).toEqual(['admin', 'chercheur', 'superviseur']);
    expect(BYPASS_ROLES).not.toContain('technicien');
    expect(BYPASS_ROLES).not.toContain('lecteur');
  });

  it('n’attribue plus le rôle superviseur', () => {
    expect(ROLES_ATTRIBUABLES).toEqual(['admin', 'chercheur', 'technicien', 'lecteur']);
  });

  it('les types de spécimens incluent « autre »', () => {
    expect(SPECIMEN_TYPES).toEqual(expect.arrayContaining(['moustique', 'tique', 'puce', 'autre']));
  });

  it('l\'accès par défaut exclut « autre »', () => {
    expect(DEFAULT_SPECIMEN_ACCESS).not.toContain('autre');
    expect(DEFAULT_SPECIMEN_ACCESS).toEqual(['moustique', 'tique', 'puce', 'phlebotome', 'culicoide']);
  });
});

// Matrice des droits validée le 2026-12-03 : une ligne par permission, une
// colonne par rôle. Toute évolution de PERMISSIONS doit passer par ici.
describe('config/rbac — matrice des permissions', () => {
  const ROLES = ['admin', 'superviseur', 'chercheur', 'technicien', 'lecteur'];
  const MATRICE = {
    //                      admin  superv chercheur techn  lecteur
    'specimens.saisir':    [true,  true,  true,     true,  false],
    'labo.saisir':         [true,  true,  true,     true,  false],
    'donnees.explorer':    [true,  true,  true,     true,  false],
    'labo.valider':        [true,  true,  true,     false, false],
    'terrain.gerer':       [true,  true,  true,     false, false],
    'projets.membres':     [true,  true,  true,     false, false],
    'dictionnaire.gerer':  [true,  true,  true,     false, false],
    'donnees.importer':    [true,  true,  true,     false, false],
    'donnees.exporter':    [true,  true,  true,     false, false],
    'utilisateurs.lister': [true,  true,  true,     false, false],
    'activite.suivre':     [true,  true,  true,     true,  false],
    'donnees.supprimer':   [true,  false, false,    false, false],
    'administration':      [true,  false, false,    false, false],
  };

  it('couvre exactement les permissions déclarées', () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual(Object.keys(MATRICE).sort());
  });

  for (const [perm, attendus] of Object.entries(MATRICE)) {
    it(perm, () => {
      expect(ROLES.map((r) => peut(r, perm))).toEqual(attendus);
    });
  }

  it('refuse une permission inconnue ou un rôle absent', () => {
    expect(peut('admin', 'inexistante')).toBe(false);
    expect(peut(undefined, 'donnees.exporter')).toBe(false);
  });
});
