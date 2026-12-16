// Session dans un cookie HttpOnly (2026-12-10).
//
// Verrouille :
// · le jeton n'est plus jamais dans le corps d'une réponse, seulement dans un
//   cookie HttpOnly + SameSite=Strict que JavaScript ne peut pas lire ;
// · ce cookie suffit à authentifier une lecture ;
// · une écriture portée par le cookie exige l'en-tête de l'application
//   (barrière CSRF en plus de SameSite) ;
// · le flux de notifications n'accepte plus ?token= dans l'adresse ;
// · la déconnexion efface le cookie, le changement de mot de passe le remplace.

const { resetBase, seedReferentiel, jetonDuCookie, MDP_TEST, prisma, app, request } = require('./helpers');

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const seConnecter = () =>
  request(app).post('/api/v1/auth/login').send({ email: 'admin@test.local', password: MDP_TEST });

const cookieDe = (r) => (r.headers['set-cookie'] || []).find((c) => c.startsWith('sm_session='));

describe('Cookie de session', () => {
  it('la connexion pose un cookie HttpOnly, SameSite=Strict, et ne renvoie pas le jeton', async () => {
    const r = await seConnecter();
    expect(r.status).toBe(200);
    expect(r.body.token).toBeUndefined();
    expect(r.body.expiresAt).toBeGreaterThan(Date.now());
    expect(r.body.user).toMatchObject({ email: 'admin@test.local' });

    const c = cookieDe(r);
    expect(c).toBeTruthy();
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toMatch(/Path=\/api/i);
    // Requête HTTP simple (pas de X-Forwarded-Proto: https) : pas de Secure,
    // sinon le navigateur ne le renverrait jamais sur le réseau interne.
    expect(c).not.toMatch(/Secure/i);
  });

  it('marque le cookie Secure derrière un proxy HTTPS', async () => {
    const r = await seConnecter().set('X-Forwarded-Proto', 'https');
    expect(cookieDe(r)).toMatch(/Secure/i);
  });

  it('le cookie seul authentifie une lecture', async () => {
    const c = cookieDe(await seConnecter());
    const moi = await request(app).get('/api/v1/auth/me').set('Cookie', c.split(';')[0]);
    expect(moi.status).toBe(200);
    expect(moi.body.user.email).toBe('admin@test.local');
  });

  it('une écriture par cookie sans l\'en-tête de l\'application est refusée', async () => {
    const c = cookieDe(await seConnecter()).split(';')[0];

    const sans = await request(app).patch('/api/v1/notifications/read-all').set('Cookie', c);
    expect(sans.status).toBe(403);

    const avec = await request(app).patch('/api/v1/notifications/read-all')
      .set('Cookie', c).set('X-SM-Client', '1');
    expect(avec.status).toBe(200);
  });

  it('l\'en-tête Authorization reste accepté sans l\'en-tête de l\'application', async () => {
    const jeton = jetonDuCookie(await seConnecter());
    const r = await request(app).patch('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${jeton}`);
    expect(r.status).toBe(200);
  });

  it('le flux de notifications refuse le jeton passé dans l\'adresse', async () => {
    const jeton = jetonDuCookie(await seConnecter());
    const r = await request(app).get(`/api/v1/notifications/stream?token=${encodeURIComponent(jeton)}`);
    expect(r.status).toBe(401);
  });

  it('la déconnexion efface le cookie', async () => {
    const r = await request(app).post('/api/v1/auth/logout');
    expect(r.status).toBe(200);
    const c = cookieDe(r);
    expect(c).toBeTruthy();
    expect(c).toMatch(/^sm_session=;/);
    expect(c).toMatch(/Expires=Thu, 01 Jan 1970/i);
  });

  it('le changement de mot de passe remplace le cookie par un jeton valide', async () => {
    const c = cookieDe(await seConnecter()).split(';')[0];
    // iat en secondes : le nouveau jeton doit être émis APRÈS la seconde du
    // changement pour ne pas être révoqué par erreur (cf. enforceAccountActive).
    await new Promise((res) => setTimeout(res, 1100));

    const r = await request(app).patch('/api/v1/auth/me/password')
      .set('Cookie', c).set('X-SM-Client', '1')
      .send({ currentPassword: MDP_TEST, newPassword: 'NouveauMdp2026' });
    expect(r.status).toBe(200);
    expect(r.body.token).toBeUndefined();
    expect(r.body.expiresAt).toBeGreaterThan(Date.now());

    const nouveau = cookieDe(r);
    expect(nouveau).toBeTruthy();
    const moi = await request(app).get('/api/v1/auth/me').set('Cookie', nouveau.split(';')[0]);
    expect(moi.status).toBe(200);
  });
});
