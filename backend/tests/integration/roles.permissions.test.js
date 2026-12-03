// Droits par rôle, vérifiés sur les vraies routes (2026-12-03).
//
// Quatre métiers : administrateur, gestionnaire de données (code chercheur),
// opérateur de saisie (technicien), visiteur (lecteur). La matrice complète vit
// dans config/rbac.js et est vérifiée ligne à ligne par tests/unit/rbac.test.js ;
// ici, on s'assure que les routes l'appliquent bien — en particulier les
// exports, qui n'avaient AUCUN contrôle de rôle : un lecteur pouvait télécharger
// toute la base en Excel.
//
// Une route « autorisée » doit seulement ne pas répondre 403 : le corps envoyé
// est parfois volontairement incomplet (400), ce qui suffit à prouver que le
// garde de rôle a laissé passer.

const bcrypt = require('bcryptjs');
const { resetBase, seedReferentiel, connecter, MDP_TEST, prisma, app, request } = require('./helpers');

let jetons;
let ctx;

async function compte(role) {
  const user = await prisma.user.create({
    data: {
      nom: 'Test', prenom: role, email: `${role}@test.local`,
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role, actif: true, specimensAutorises: ['moustique', 'tique', 'puce'],
    },
  });
  await prisma.membreProjet.create({ data: { projetId: ctx.projet.id, userId: user.id } });
  return connecter(`${role}@test.local`);
}

beforeEach(async () => {
  await resetBase();
  const ref = await seedReferentiel();
  const projet  = await prisma.projet.create({ data: { code: 'P1', nom: 'P1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-P1', projetId: projet.id, dateDebut: new Date('2026-09-01') } });
  const loc     = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc' } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: loc.id, typeMethodeId: ref.cdc.id, numero: 1, datePose: new Date('2026-09-01'), dateReleve: new Date('2026-09-02') },
  });
  const moustique = await prisma.moustique.create({
    data: { idTerrain: 'M_1', methodeId: methode.id, localiteId: loc.id, taxonomieId: ref.espece.id, nombre: 1, sexe: 'F' },
  });
  ctx = { projet, mission, methode, moustique, ref };

  jetons = {
    admin:      await connecter(),
    chercheur:  await compte('chercheur'),
    technicien: await compte('technicien'),
    lecteur:    await compte('lecteur'),
  };
});

afterAll(async () => {
  await prisma.$disconnect();
});

const appel = (role, methode, url, corps) => {
  const r = request(app)[methode](url).set('Authorization', `Bearer ${jetons[role]}`);
  return corps ? r.send(corps) : r;
};

// [description, méthode, url (fonction de ctx), corps, rôles autorisés]
const CAS = [
  ['consulter les moustiques', 'get', () => '/api/v1/moustiques', null, ['admin', 'chercheur', 'technicien', 'lecteur']],
  ['voir les statistiques', 'get', () => '/api/v1/dashboard/stats', null, ['admin', 'chercheur', 'technicien', 'lecteur']],
  ['saisir un moustique', 'post', () => '/api/v1/moustiques', () => ({ methodeId: ctx.methode.id, taxonomieId: ctx.ref.espece.id }), ['admin', 'chercheur', 'technicien']],
  ['explorer les données', 'get', () => '/api/v1/recherche/specimens', null, ['admin', 'chercheur', 'technicien']],
  ['exporter l\'exploration', 'get', () => '/api/v1/recherche/specimens/export', null, ['admin', 'chercheur']],
  ['exporter les moustiques', 'get', () => '/api/v1/moustiques/export', null, ['admin', 'chercheur']],
  ['importer un fichier', 'post', () => '/api/v1/import/moustiques/validate', {}, ['admin', 'chercheur']],
  ['créer une mission', 'post', () => '/api/v1/missions', {}, ['admin', 'chercheur']],
  ['enrichir un dictionnaire', 'post', () => '/api/v1/dictionnaire/types-habitat', { code: 'X', nom: 'X' }, ['admin', 'chercheur']],
  ['lister les utilisateurs', 'get', () => '/api/v1/auth/users', null, ['admin', 'chercheur']],
  ['créer un compte', 'post', () => '/api/v1/auth/users', {}, ['admin']],
  ['consulter le journal d\'audit', 'get', () => '/api/v1/dictionnaire/audit-logs', null, ['admin']],
  ['supprimer un moustique', 'delete', () => `/api/v1/moustiques/${ctx.moustique.id}`, null, ['admin']],
];

describe.each(CAS)('%s', (_desc, methode, url, corps, autorises) => {
  for (const role of ['admin', 'chercheur', 'technicien', 'lecteur']) {
    const attendu = autorises.includes(role);
    it(`${role} : ${attendu ? 'autorisé' : 'refusé'}`, async () => {
      const r = await appel(role, methode, url(), typeof corps === 'function' ? corps() : corps);
      if (attendu) expect(r.status).not.toBe(403);
      else expect(r.status).toBe(403);
    });
  }
});

describe('Attribution des rôles', () => {
  it('refuse de créer un compte « superviseur », rôle retiré', async () => {
    const r = await appel('admin', 'post', '/api/v1/auth/users', {
      nom: 'X', prenom: 'Y', email: 'sup@test.local', password: 'MotDePasse123!', role: 'superviseur',
    });
    expect(r.status).toBe(400);
    // Contre-épreuve : le même corps avec un rôle actuel est accepté.
    const ok = await appel('admin', 'post', '/api/v1/auth/users', {
      nom: 'X', prenom: 'Y', email: 'sup@test.local', password: 'MotDePasse123!', role: 'chercheur',
    });
    expect(ok.status).toBe(201);
  });

  it('un ancien superviseur garde les droits d\'un gestionnaire', async () => {
    await prisma.user.create({
      data: { nom: 'S', prenom: 'S', email: 'superviseur@test.local', passwordHash: await bcrypt.hash(MDP_TEST, 10), role: 'superviseur', actif: true },
    });
    const jeton = await connecter('superviseur@test.local');
    const exp = await request(app).get('/api/v1/moustiques/export').set('Authorization', `Bearer ${jeton}`);
    expect(exp.status).toBe(200);
    const sup = await request(app).delete(`/api/v1/moustiques/${ctx.moustique.id}`).set('Authorization', `Bearer ${jeton}`);
    expect(sup.status).toBe(403);
  });

  it('publie la matrice des permissions au frontend', async () => {
    const r = await appel('lecteur', 'get', '/api/v1/rbac/config');
    expect(r.status).toBe(200);
    expect(r.body.permissions['donnees.exporter']).toEqual(expect.arrayContaining(['admin', 'chercheur']));
    expect(r.body.rolesAttribuables).not.toContain('superviseur');
  });
});
