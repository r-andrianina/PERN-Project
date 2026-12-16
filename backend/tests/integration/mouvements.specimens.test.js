// Journal des déplacements entre containers (audit 2026-12-09).
// Un changement de boîte / plaque / position écrit une ligne ; une modification
// qui ne déplace rien n'en écrit pas ; l'historique est lisible sur la fiche.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let methode;
let c1;
let c2;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  const mission = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  methode = await prisma.methodeCollecte.create({ data: { localiteId: localite.id, typeMethodeId: ref.cdc.id } });
  c1 = await prisma.container.create({ data: { code: 'BOX-1', type: 'BOITE', capacity: 81, missionId: mission.id } });
  c2 = await prisma.container.create({ data: { code: 'BOX-2', type: 'BOITE', capacity: 81, missionId: mission.id } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);

const moustique = () => prisma.moustique.create({ data: {
  idTerrain: 'M1', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
  containerId: c1.id, position: 'A1',
} });

describe('Journal des déplacements', () => {
  it('changement de boîte et de position : une ligne, avec les codes', async () => {
    const m = await moustique();
    const r = await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ containerId: c2.id, position: 'B2' });
    expect(r.status).toBe(200);

    const mv = await prisma.mouvementSpecimen.findMany({ where: { specimenType: 'moustique', specimenId: m.id } });
    expect(mv).toHaveLength(1);
    expect(mv[0]).toMatchObject({
      ancienContainerId: c1.id, ancienContainerCode: 'BOX-1', anciennePosition: 'A1',
      nouveauContainerId: c2.id, nouveauContainerCode: 'BOX-2', nouvellePosition: 'B2',
    });
    expect(mv[0].userId).not.toBeNull();
  });

  it('changement de position seule, puis sortie du container', async () => {
    const m = await moustique();
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ position: 'A2' });
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ containerId: null, position: null });

    const r = await auth(request(app).get(`/api/v1/moustiques/${m.id}/mouvements`));
    expect(r.status).toBe(200);
    expect(r.body.mouvements).toHaveLength(2);
    // Du plus récent au plus ancien.
    expect(r.body.mouvements[0]).toMatchObject({ anciennePosition: 'A2', nouveauContainerId: null, nouvellePosition: null });
    expect(r.body.mouvements[1]).toMatchObject({ anciennePosition: 'A1', nouvellePosition: 'A2', nouveauContainerCode: 'BOX-1' });
    expect(r.body.mouvements[0].user).toHaveProperty('nom');
  });

  it('modification sans déplacement : aucune ligne', async () => {
    const m = await moustique();
    await auth(request(app).put(`/api/v1/moustiques/${m.id}`)).send({ notes: 'relu', containerId: c1.id, position: 'A1' });
    expect(await prisma.mouvementSpecimen.count()).toBe(0);
  });

  it('tiques : même journal via la fabrique commune', async () => {
    const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Ixodida', type: 'tique' } });
    const t = await prisma.tique.create({ data: {
      idTerrain: 'T1', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ordre.id,
    } });
    await auth(request(app).put(`/api/v1/tiques/${t.id}`)).send({ containerId: c1.id, position: 'C3' });
    const r = await auth(request(app).get(`/api/v1/tiques/${t.id}/mouvements`));
    expect(r.body.mouvements).toHaveLength(1);
    expect(r.body.mouvements[0]).toMatchObject({ ancienContainerId: null, nouveauContainerCode: 'BOX-1', nouvellePosition: 'C3' });
  });
});
