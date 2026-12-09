// Audit des suppressions groupées (2026-12-09).
//
// Jusqu'à cette date, AUCUNE suppression groupée n'était journalisée : le code
// écrivait entity_id = NULL, la colonne le refusait, et logAudit avalait
// l'erreur. Ces tests verrouillent l'entrée ET son contenu (quelles lignes).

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

async function moustiques(n) {
  const ids = [];
  for (let i = 1; i <= n; i++) {
    const m = await prisma.moustique.create({ data: {
      idTerrain: `M${i}`, methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ref.espece.id,
    } });
    ids.push(m.id);
  }
  return ids;
}

describe('Suppression groupée journalisée', () => {
  it('moustiques (route propre) : une entrée, avec les lignes supprimées', async () => {
    const ids = await moustiques(3);
    const r = await auth(request(app).delete('/api/v1/moustiques/bulk')).send({ ids: ids.slice(0, 2) });
    expect(r.status).toBe(200);

    const entrees = await prisma.auditLog.findMany({ where: { entity: 'Moustique', action: 'DELETE' } });
    expect(entrees).toHaveLength(1);
    expect(entrees[0].entityId).toBeNull();
    expect(entrees[0].oldValues).toMatchObject({ bulkDelete: true, deleted: 2, skipped: 0 });
    expect(entrees[0].oldValues.supprimes.map((s) => s.idTerrain).sort()).toEqual(['M1', 'M2']);
  });

  it('tiques (fabrique commune aux autres types) : même contenu', async () => {
    const ordre = await prisma.taxonomieSpecimen.create({ data: { niveau: 'ordre', nom: 'Ixodida', type: 'tique' } });
    const t = await prisma.tique.create({ data: {
      idTerrain: 'T1', methodeId: methode.id, localiteId: methode.localiteId, taxonomieId: ordre.id,
    } });
    const r = await auth(request(app).delete('/api/v1/tiques/bulk')).send({ ids: [t.id] });
    expect(r.status).toBe(200);

    const e = await prisma.auditLog.findFirst({ where: { entity: 'Tique', action: 'DELETE' } });
    expect(e.oldValues).toMatchObject({ bulkDelete: true, deleted: 1, supprimes: [{ id: t.id, idTerrain: 'T1' }] });
  });

  it('le journal d\'audit liste l\'entrée sans planter sur l\'identifiant vide', async () => {
    const ids = await moustiques(1);
    await auth(request(app).delete('/api/v1/moustiques/bulk')).send({ ids });
    const r = await auth(request(app).get('/api/v1/dictionnaire/audit-logs'));
    expect(r.status).toBe(200);
    const items = r.body.items ?? r.body.logs ?? r.body.data;
    expect(items.some((i) => i.entity === 'Moustique' && i.entityId === null)).toBe(true);
  });
});
