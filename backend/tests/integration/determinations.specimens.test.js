// Provenance de l'identification (audit 2026-12-09) : historique des
// déterminations — qui (fiche Personnel), comment, quand, et le compte qui a
// saisi. Une ligne à la création, puis à chaque changement de taxon ou
// provenance renseignée ; rien pour une modification qui n'y touche pas.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let methode;
let taxo2;
let expert;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  methode = await prisma.methodeCollecte.create({ data: { localiteId: localite.id, typeMethodeId: ref.cdc.id } });
  taxo2 = await prisma.taxonomieSpecimen.create({ data: {
    niveau: 'espece', nom: 'arabiensis', type: 'moustique', parentId: ref.espece.parentId,
  } });
  expert = await prisma.personnel.create({ data: { nom: 'RAKOTO Expert' } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);
const historique = (id) => auth(request(app).get(`/api/v1/moustiques/${id}/determinations`));

describe('Historique des déterminations', () => {
  it('création : première détermination, avec la provenance saisie', async () => {
    const r = await auth(request(app).post('/api/v1/moustiques')).send({
      methodeId: methode.id, taxonomieId: ref.espece.id, idTerrain: 'M1',
      identifieParId: expert.id, methodeIdentification: 'morphologique', dateIdentification: '2026-12-01',
    });
    expect(r.status).toBe(201);
    const h = await historique(r.body.moustique.id);
    expect(h.status).toBe(200);
    expect(h.body.determinations).toHaveLength(1);
    expect(h.body.determinations[0]).toMatchObject({
      taxonomieId: ref.espece.id, methode: 'morphologique',
      identifiePar: { nom: 'RAKOTO Expert' }, saisiPar: { nom: expect.any(String) },
    });
    expect(h.body.determinations[0].taxonLibelle).toBeTruthy();
    expect(h.body.determinations[0].dateIdentification.slice(0, 10)).toBe('2026-12-01');
  });

  it('création sans provenance : méthode « non précisée »', async () => {
    const r = await auth(request(app).post('/api/v1/moustiques')).send({
      methodeId: methode.id, taxonomieId: ref.espece.id, idTerrain: 'M2',
      methodeIdentification: '', identifieParId: '',
    });
    expect(r.status).toBe(201);
    const h = await historique(r.body.moustique.id);
    expect(h.body.determinations[0]).toMatchObject({ methode: 'non_precisee', identifiePar: null });
  });

  it('changement de taxon puis confirmation moléculaire du même taxon', async () => {
    const m = await prisma.moustique.create({ data: {
      idTerrain: 'M3', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
    } });
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ taxonomieId: taxo2.id, methodeIdentification: 'moleculaire' });
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ notes: 'relu' }); // sans effet
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ identifieParId: expert.id, methodeIdentification: 'moleculaire' });

    const h = (await historique(m.id)).body.determinations;
    expect(h).toHaveLength(2);
    expect(h[0]).toMatchObject({ taxonomieId: taxo2.id, methode: 'moleculaire', identifiePar: { id: expert.id } });
    expect(h[1]).toMatchObject({ taxonomieId: taxo2.id, methode: 'moleculaire', identifiePar: null });
  });

  it('personne inconnue : 400, rien n\'est modifié', async () => {
    const m = await prisma.moustique.create({ data: {
      idTerrain: 'M4', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
    } });
    const r = await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ taxonomieId: taxo2.id, identifieParId: 9999 });
    expect(r.status).toBe(400);
    expect((await prisma.moustique.findUnique({ where: { id: m.id } })).taxonomieId).toBe(ref.espece.id);
    expect(await prisma.determinationSpecimen.count()).toBe(0);
  });

  it('mode split : une détermination par individu créé', async () => {
    const mission = await prisma.mission.findFirst();
    const boite = await prisma.container.create({ data: { code: 'BOX-1', type: 'BOITE', capacity: 81, missionId: mission.id } });
    const r = await auth(request(app).post('/api/v1/moustiques')).send({
      methodeId: methode.id, taxonomieId: ref.espece.id, nombre: 3, containerId: boite.id, insertMode: 'split',
      methodeIdentification: 'morphologique',
    });
    expect(r.status).toBe(201);
    const lignes = await prisma.determinationSpecimen.findMany();
    expect(lignes).toHaveLength(3);
    expect(new Set(lignes.map((l) => l.specimenId)).size).toBe(3);
    expect(lignes.every((l) => l.methode === 'morphologique')).toBe(true);
  });
});
