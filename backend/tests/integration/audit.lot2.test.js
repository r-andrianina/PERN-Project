// Audit du 2026-12-09, lot 2.
//  - Un repas de sang (moustique) ou un gorgement (tique) non saisi s'enregistre
//    « NC » (non contrôlé) et non plus « N » (à jeun), qui est une observation.
//  - La recherche du fokontany répond clairement quand la table PostGIS
//    `fokontany_geo` (chargée hors migrations) est absente, au lieu d'un 500.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let methode;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  methode = await prisma.methodeCollecte.create({ data: { localiteId: localite.id, typeMethodeId: ref.cdc.id } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);

describe('Repas de sang non saisi = NC', () => {
  it('API : une femelle créée sans repas de sang est « NC »', async () => {
    const r = await auth(request(app).post('/api/v1/moustiques')).send({
      methodeId: methode.id, taxonomieId: ref.espece.id, idTerrain: 'M1', sexe: 'F',
    });
    expect(r.status).toBe(201);
    const m = await prisma.moustique.findFirst({ where: { idTerrain: 'M1' } });
    expect(m.repasSang).toBe('NC');
  });

  it('base : le défaut des colonnes est NC (moustiques et tiques)', async () => {
    const m = await prisma.moustique.create({ data: {
      idTerrain: 'M2', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
    } });
    expect(m.repasSang).toBe('NC');
    const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Ixodida', type: 'tique' } });
    const t = await prisma.tique.create({ data: {
      idTerrain: 'T1', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ordre.id,
    } });
    expect(t.gorge).toBe('NC');
  });

  it('une valeur saisie « N » reste « N »', async () => {
    const r = await auth(request(app).post('/api/v1/moustiques')).send({
      methodeId: methode.id, taxonomieId: ref.espece.id, idTerrain: 'M3', sexe: 'F', repasSang: 'N',
    });
    expect(r.status).toBe(201);
    expect((await prisma.moustique.findFirst({ where: { idTerrain: 'M3' } })).repasSang).toBe('N');
  });
});

describe('Recherche du fokontany', () => {
  it('table absente : réponse 200 explicite ; table présente : recherche normale', async () => {
    const [{ existe }] = await prisma.$queryRawUnsafe(
      'SELECT to_regclass(\'public.fokontany_geo\') IS NOT NULL AS existe',
    );
    const r = await auth(request(app).get('/api/v1/localites/lookup-fokontany'))
      .query({ lat: -18.91, lng: 47.53 });
    expect(r.status).toBe(200);
    if (existe) {
      expect(r.body.indisponible).toBeUndefined();
    } else {
      expect(r.body).toMatchObject({ match: false, nearest: null, indisponible: true });
      expect(r.body.message).toMatch(/fokontany_geo/);
    }
  });
});
