// Tableau de bord — individus ET fiches, et fenêtre du graphique mensuel.
//
// Contexte (2026-12-17), constaté sur les captures du compte visiteur :
//   1. les cartes affichaient des INDIVIDUS (somme de `nombre`) quand les
//      listes et la carte comptent des FICHES — 1 566 moustiques ici, 475 dans
//      la liste, sans rien pour relier les deux ;
//   2. le graphique couvrait les 6 mois avant aujourd'hui : entre deux
//      campagnes il était vide alors que la base était pleine.
// Le cloisonnement du tableau de bord est couvert par cloisonnement.test.js ;
// ici il n'est revérifié que sur ce qui est nouveau (fiches, période).

const bcrypt = require('bcryptjs');
const {
  resetBase, seedReferentiel, connecter, MDP_TEST,
  prisma, app, request,
} = require('./helpers');

let ref;
let jetonAdmin;
let jetonVisiteur;
let methodeA;

const cleMois = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

async function creerProjet(code) {
  const projet = await prisma.projet.create({ data: { code, nom: code } });
  const mission = await prisma.mission.create({
    data: { ordreMission: `OM-${code}`, projetId: projet.id, dateDebut: new Date('2025-01-01') },
  });
  const localite = await prisma.localite.create({ data: { missionId: mission.id, nom: `Loc-${code}` } });
  const methode = await prisma.methodeCollecte.create({
    data: { localiteId: localite.id, typeMethodeId: ref.cdc.id, numero: 1 },
  });
  return { projet, methode };
}

function moustique(methode, idTerrain, nombre, date) {
  return prisma.moustique.create({
    data: {
      idTerrain, methodeId: methode.id, localiteId: methode.localiteId,
      taxonomieId: ref.espece.id, nombre, sexe: 'F', dateCollecte: new Date(date),
    },
  });
}

beforeEach(async () => {
  await resetBase();
  ref = await seedReferentiel();
  jetonAdmin = await connecter();

  const a = await creerProjet('PROJ-A');
  const b = await creerProjet('PROJ-B');
  methodeA = a.methode;

  // Projet A : 2 fiches, 4 individus, collectées en mars 2025 — bien avant
  // les 6 derniers mois, c'est le cas qui affichait un graphique vide.
  await moustique(a.methode, 'A_1', 3, '2025-03-10');
  await moustique(a.methode, 'A_2', 1, '2025-03-20');
  // Projet B : 1 fiche, 5 individus, septembre 2026.
  await moustique(b.methode, 'B_1', 5, '2026-09-15');

  const visiteur = await prisma.user.create({
    data: {
      nom: 'Test', prenom: 'Visiteur', email: 'visiteur@test.local',
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'lecteur', actif: true, specimensAutorises: ['moustique', 'tique'],
    },
  });
  await prisma.membreProjet.create({ data: { projetId: a.projet.id, userId: visiteur.id } });
  jetonVisiteur = await connecter('visiteur@test.local');
});

afterAll(async () => {
  await prisma.$disconnect();
});

const lire = (jeton) => request(app).get('/api/v1/dashboard/stats').set('Authorization', `Bearer ${jeton}`);
const somme = (parMois, type) => parMois.reduce((s, m) => s + (m[type] ?? 0), 0);

// ---------------------------------------------------------------------------
describe('Individus et fiches', () => {
  it('renvoie les deux comptes, séparément', async () => {
    const r = await lire(jetonVisiteur);

    expect(r.status).toBe(200);
    expect(r.body.totaux.moustiques).toBe(4);        // individus
    expect(r.body.totaux.fiches.moustiques).toBe(2); // fiches, comme la liste
  });

  it('un type autorisé mais vide vaut 0, un type non autorisé reste null', async () => {
    const r = await lire(jetonVisiteur);

    expect(r.body.totaux.fiches.tiques).toBe(0);
    expect(r.body.totaux.fiches.puces).toBeNull();
    expect(r.body.totaux.puces).toBeNull();
  });

  it('CONTRE-ÉPREUVE : l’admin compte les deux projets', async () => {
    const r = await lire(jetonAdmin);

    expect(r.body.totaux.moustiques).toBe(9);
    expect(r.body.totaux.fiches.moustiques).toBe(3);
  });
});

// ---------------------------------------------------------------------------
describe('Fenêtre du graphique mensuel', () => {
  it('s’arrête au dernier mois collecté, sur 12 mois', async () => {
    const r = await lire(jetonVisiteur);

    expect(r.body.periode).toEqual({ debut: '2024-04', fin: '2025-03' });
    expect(r.body.parMois).toHaveLength(12);
    expect(r.body.parMois.at(-1)).toMatchObject({ cle: '2025-03', moustique: 4 });
    expect(somme(r.body.parMois, 'moustique')).toBe(4);
  });

  it('se cale sur les projets du visiteur, pas sur la collecte la plus récente de l’institut', async () => {
    // Le projet B (septembre 2026) ne doit ni apparaître, ni déplacer la fenêtre.
    const r = await lire(jetonVisiteur);

    expect(r.body.periode.fin).toBe('2025-03');
  });

  it('CONTRE-ÉPREUVE : l’admin voit la fenêtre se terminer en septembre 2026', async () => {
    const r = await lire(jetonAdmin);

    expect(r.body.periode.fin).toBe('2026-09');
    expect(somme(r.body.parMois, 'moustique')).toBe(5); // mars 2025 sort de la fenêtre
  });

  it('ne dépasse jamais le mois courant, même avec une date saisie dans le futur', async () => {
    await moustique(methodeA, 'A_FUTUR', 1, '2099-01-01');
    const r = await lire(jetonVisiteur);

    expect(r.body.periode.fin).toBe(cleMois(new Date()));
  });

  it('sans aucune collecte, la fenêtre se termine au mois courant', async () => {
    await prisma.membreProjet.deleteMany({});
    const r = await lire(jetonVisiteur);

    expect(r.status).toBe(200);
    expect(r.body.periode.fin).toBe(cleMois(new Date()));
    expect(somme(r.body.parMois, 'moustique')).toBe(0);
    expect(r.body.aucunProjet).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('Compte sans projet', () => {
  it('le visiteur rattaché à un projet n’est pas signalé', async () => {
    const r = await lire(jetonVisiteur);

    expect(r.body.aucunProjet).toBe(false);
  });

  it('l’admin, qui voit tout sans être membre, n’est jamais signalé', async () => {
    const r = await lire(jetonAdmin);

    expect(r.body.aucunProjet).toBe(false);
  });
});
