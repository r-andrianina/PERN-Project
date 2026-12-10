// Connexion et prolongation de session (2026-12-02).
//
// Trois comportements verrouillés ici :
// · un compte en attente n'est révélé qu'à qui connaît son mot de passe ;
// · le quota d'échecs est compté par compte, pas par adresse IP — derrière le
//   NAT de l'institut, les fautes de frappe d'un collègue bloquaient tout le
//   monde ;
// · POST /auth/refresh prolonge une session valide et refuse un compte coupé.

const bcrypt = require('bcryptjs');
const { resetBase, seedReferentiel, connecter, jetonDuCookie, MDP_TEST, prisma, app, request } = require('./helpers');

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const tenter = (email, password) =>
  request(app).post('/api/v1/auth/login').send({ email, password });

const creerCompte = async (email, actif) =>
  prisma.user.create({
    data: {
      nom: 'Compte', prenom: 'Test', email,
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'technicien', actif,
    },
  });

// ---------------------------------------------------------------------------
describe('Compte en attente de validation', () => {
  it('un mauvais mot de passe reçoit la même réponse qu\'un email inconnu', async () => {
    await creerCompte('attente1@test.local', false);

    const surCompte  = await tenter('attente1@test.local', 'auHasard123!');
    const surInconnu = await tenter('personne@test.local', 'auHasard123!');

    expect(surCompte.status).toBe(401);
    expect(surCompte.body.error).toBe(surInconnu.body.error);
    expect(surInconnu.status).toBe(401);
  });

  it('le bon mot de passe obtient le message « en attente »', async () => {
    await creerCompte('attente2@test.local', false);
    const r = await tenter('attente2@test.local', MDP_TEST);
    expect(r.status).toBe(403);
    expect(r.body.error).toMatch(/attente de validation/);
    expect(jetonDuCookie(r)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('Quota d\'échecs de connexion', () => {
  it('les échecs d\'un compte ne bloquent pas un collègue sur le même poste', async () => {
    await creerCompte('collegue@test.local', true);

    for (let i = 0; i < 5; i += 1) {
      expect((await tenter('distrait@test.local', 'mauvais123!')).status).toBe(401);
    }
    // Le 6e essai du même compte est bloqué…
    expect((await tenter('distrait@test.local', 'mauvais123!')).status).toBe(429);
    // …la casse de l'email ne donne pas un nouveau quota…
    expect((await tenter('DISTRAIT@test.local', 'mauvais123!')).status).toBe(429);
    // …mais le collègue, depuis la même adresse IP, se connecte.
    const r = await tenter('collegue@test.local', MDP_TEST);
    expect(r.status).toBe(200);
    expect(jetonDuCookie(r)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
describe('POST /auth/refresh', () => {
  const prolonger = (jeton) => {
    const req = request(app).post('/api/v1/auth/refresh');
    return jeton ? req.set('Authorization', `Bearer ${jeton}`) : req;
  };

  it('émet un nouveau jeton utilisable, avec le profil à jour', async () => {
    const jeton = await connecter();
    const r = await prolonger(jeton);

    expect(r.status).toBe(200);
    expect(r.body.token).toBeUndefined();
    expect(r.body.expiresAt).toBeGreaterThan(Date.now());
    expect(r.body.user).toMatchObject({ email: 'admin@test.local', role: 'admin' });
    expect(r.body.user.passwordHash).toBeUndefined();

    const moi = await request(app).get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${jetonDuCookie(r)}`);
    expect(moi.status).toBe(200);
  });

  it('refuse sans jeton', async () => {
    expect((await prolonger(null)).status).toBe(401);
  });

  it('refuse un compte désactivé entre-temps', async () => {
    const compte = await creerCompte('coupe@test.local', true);
    const jeton  = await connecter('coupe@test.local');

    await prisma.user.update({ where: { id: compte.id }, data: { actif: false } });
    // Le statut du compte est mis en cache 30 s par verifyToken : on purge
    // comme le fait la route admin de désactivation.
    require('../../src/middlewares/auth.middleware').invalidateUserStatus(compte.id);

    expect((await prolonger(jeton)).status).toBe(401);
  });
});
