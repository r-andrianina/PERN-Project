// Suppressions : refuser plutôt qu'effacer en cascade (2026-12-10).
//
// Verrouille :
// · la suppression d'une méthode compte ses hôtes et ses « autres spécimens »
//   (avant : effacés en cascade sans avertissement) ;
// · une mission dont une boîte contient encore des spécimens n'est pas
//   supprimée (avant : les spécimens perdaient leur rangement) ;
// · une solution de conservation utilisée par un « autre spécimen », une
//   personne qui a identifié un spécimen ne sont pas supprimées ;
// · la base elle-même refuse (RESTRICT), même hors de l'application ;
// · supprimer un spécimen efface aussi son historique (déplacements,
//   déterminations) au lieu de le laisser orphelin.

const { resetBase, seedReferentiel, connecter, prisma, app, request } = require('./helpers');

let jeton;
let ref;
let mission;
let localite;
let methode;

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  const projet = await prisma.projet.create({ data: { code: 'P1', nom: 'Projet 1' } });
  mission  = await prisma.mission.create({ data: { ordreMission: 'OM-1', projetId: projet.id, dateDebut: new Date('2026-01-01') } });
  localite = await prisma.localite.create({ data: { missionId: mission.id, nom: 'Loc', code: 'L1' } });
  methode  = await prisma.methodeCollecte.create({ data: { localiteId: localite.id, typeMethodeId: ref.cdc.id } });
  jeton = await connecter();
});

afterAll(async () => { await prisma.$disconnect(); });

const auth = (r) => r.set('Authorization', `Bearer ${jeton}`);
const suffixe = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const creerHote = async () => {
  const taxon = await prisma.taxonomieHote.create({ data: { niveau: 'espece', nom: `Rattus ${suffixe()}` } });
  return prisma.hote.create({ data: { methodeId: methode.id, taxonomieHoteId: taxon.id } });
};

const creerAutre = async (extra = {}) => {
  const type = await prisma.typeAutreSpecimen.upsert({
    where: { code: 'TEST_AUTRE' }, update: {}, create: { code: 'TEST_AUTRE', nom: 'Autre (test)' },
  });
  return prisma.autreSpecimen.create({ data: { methodeId: methode.id, localiteId: localite.id, typeSpecimenId: type.id, ...extra } });
};

const creerMoustique = (extra = {}) => prisma.moustique.create({ data: {
  idTerrain: `M-${suffixe()}`, methodeId: methode.id, localiteId: localite.id, taxonomieId: ref.espece.id, ...extra,
} });

describe('Méthode : tout ce qui y est rattaché compte', () => {
  it('refuse tant qu\'un hôte y est rattaché, et le garde', async () => {
    const hote = await creerHote();
    const r = await auth(request(app).delete(`/api/v1/methodes/${methode.id}`));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/hôte/);
    expect(await prisma.hote.findUnique({ where: { id: hote.id } })).not.toBeNull();
  });

  it('refuse tant qu\'un « autre spécimen » y est rattaché', async () => {
    await creerAutre();
    const r = await auth(request(app).delete(`/api/v1/methodes/${methode.id}`));
    expect(r.status).toBe(409);
    expect(await prisma.methodeCollecte.findUnique({ where: { id: methode.id } })).not.toBeNull();
  });

  it('supprime une méthode vide', async () => {
    const r = await auth(request(app).delete(`/api/v1/methodes/${methode.id}`));
    expect(r.status).toBe(200);
  });
});

describe('Mission : boîtes non vides', () => {
  it('refuse si une boîte de la mission contient un spécimen d\'une autre mission', async () => {
    // Mission vide (aucune localité) mais sa boîte range un spécimen d'ailleurs.
    const autre = await prisma.mission.create({ data: { ordreMission: 'OM-2', projetId: mission.projetId, dateDebut: new Date('2026-02-01') } });
    const boite = await prisma.container.create({ data: { code: 'BOX-X', type: 'BOITE', capacity: 81, missionId: autre.id } });
    const m = await creerMoustique({ containerId: boite.id, position: 'A1' });

    const r = await auth(request(app).delete(`/api/v1/missions/${autre.id}`));
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/boîte/);
    expect((await prisma.moustique.findUnique({ where: { id: m.id } })).containerId).toBe(boite.id);
  });

  it('supprime une mission vide avec ses boîtes vides', async () => {
    const autre = await prisma.mission.create({ data: { ordreMission: 'OM-3', projetId: mission.projetId, dateDebut: new Date('2026-03-01') } });
    const boite = await prisma.container.create({ data: { code: 'BOX-V', type: 'BOITE', capacity: 81, missionId: autre.id } });
    const r = await auth(request(app).delete(`/api/v1/missions/${autre.id}`));
    expect(r.status).toBe(200);
    expect(await prisma.container.findUnique({ where: { id: boite.id } })).toBeNull();
  });
});

describe('Dictionnaires', () => {
  it('une solution utilisée par un « autre spécimen » n\'est pas supprimée', async () => {
    const sol = await prisma.solutionConservation.create({ data: { nom: 'RNAlater-test' } });
    await creerAutre({ solutionId: sol.id });
    const r = await auth(request(app).delete(`/api/v1/dictionnaire/solutions-conservation/${sol.id}`));
    expect(r.status).toBe(409);
  });

  it('une personne qui a identifié un spécimen n\'est pas supprimée', async () => {
    const p = await prisma.personnel.create({ data: { nom: 'RAKOTO Test' } });
    const m = await creerMoustique();
    await prisma.determinationSpecimen.create({ data: {
      specimenType: 'moustique', specimenId: m.id, taxonLibelle: 'An. gambiae', identifieParId: p.id,
    } });
    const r = await auth(request(app).delete(`/api/v1/dictionnaire/personnel/${p.id}`));
    expect(r.status).toBe(409);
  });
});

describe('La base refuse d\'elle-même', () => {
  it('supprimer directement une mission avec localités échoue (RESTRICT)', async () => {
    await expect(prisma.mission.delete({ where: { id: mission.id } })).rejects.toMatchObject({ code: 'P2003' });
    expect(await prisma.localite.count()).toBe(1);
  });

  it('supprimer directement une méthode avec un hôte échoue', async () => {
    await creerHote();
    await expect(prisma.methodeCollecte.delete({ where: { id: methode.id } })).rejects.toMatchObject({ code: 'P2003' });
  });

  it('supprimer directement une boîte non vide échoue au lieu de vider le rangement', async () => {
    const boite = await prisma.container.create({ data: { code: 'BOX-R', type: 'BOITE', capacity: 81, missionId: mission.id } });
    await creerMoustique({ containerId: boite.id, position: 'B2' });
    await expect(prisma.container.delete({ where: { id: boite.id } })).rejects.toMatchObject({ code: 'P2003' });
  });
});

describe('Historique d\'un spécimen supprimé', () => {
  const historique = async (id) => ({
    mouvements:     await prisma.mouvementSpecimen.count({ where: { specimenType: 'moustique', specimenId: id } }),
    determinations: await prisma.determinationSpecimen.count({ where: { specimenType: 'moustique', specimenId: id } }),
  });

  const avecHistorique = async () => {
    const m = await creerMoustique();
    await prisma.mouvementSpecimen.create({ data: { specimenType: 'moustique', specimenId: m.id, nouvellePosition: 'A1' } });
    await prisma.determinationSpecimen.create({ data: { specimenType: 'moustique', specimenId: m.id, taxonLibelle: 'An. gambiae' } });
    return m;
  };

  it('suppression unitaire : l\'historique part avec le spécimen', async () => {
    const m = await avecHistorique();
    const autre = await avecHistorique();
    const r = await auth(request(app).delete(`/api/v1/moustiques/${m.id}`));
    expect(r.status).toBe(200);
    expect(await historique(m.id)).toEqual({ mouvements: 0, determinations: 0 });
    // Celui d'un autre spécimen est intact.
    expect(await historique(autre.id)).toEqual({ mouvements: 1, determinations: 1 });
  });

  it('suppression groupée : idem', async () => {
    const a = await avecHistorique();
    const b = await avecHistorique();
    const r = await auth(request(app).delete('/api/v1/moustiques/bulk')).send({ ids: [a.id, b.id] });
    expect(r.status).toBe(200);
    expect(r.body.deleted).toBe(2);
    expect(await historique(a.id)).toEqual({ mouvements: 0, determinations: 0 });
    expect(await historique(b.id)).toEqual({ mouvements: 0, determinations: 0 });
  });

  it('suppression groupée d\'un autre type (fabrique) : idem', async () => {
    const t = await prisma.tique.create({ data: {
      idTerrain: `T-${suffixe()}`, methodeId: methode.id, localiteId: localite.id, taxonomieId: ref.espece.id,
    } });
    await prisma.mouvementSpecimen.create({ data: { specimenType: 'tique', specimenId: t.id, nouvellePosition: 'A1' } });
    const r = await auth(request(app).delete('/api/v1/tiques/bulk')).send({ ids: [t.id] });
    expect(r.status).toBe(200);
    expect(await prisma.mouvementSpecimen.count({ where: { specimenType: 'tique', specimenId: t.id } })).toBe(0);
  });
});
