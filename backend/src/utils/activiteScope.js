// backend/src/utils/activiteScope.js
// Périmètre du flux d'activité (centre de notifications) — 2026-12-17.
//
// Avant cette date, GET /notifications renvoyait à TOUT utilisateur connecté
// le journal d'audit complet de l'application (seules les connexions étaient
// exclues), valeurs avant/après comprises : changements de rôle et d'e-mail
// des comptes, membres ajoutés aux projets, activité de projets auxquels
// l'utilisateur n'a pas accès. Constaté en préparant l'accès des visiteurs.
//
// Règles :
//   - permission `activite.suivre` absente (visiteur) → aucun flux ;
//   - comptes et membres de projets → administrateurs seulement ;
//   - rôles qui voient tous les projets → toute l'activité restante ;
//   - rôles cloisonnés → l'activité des entités de LEURS projets, plus celle
//     des dictionnaires communs. Toute entité qu'on ne sait pas rattacher à un
//     projet (labo, pools, imports…) est MASQUÉE : le défaut est fermé, une
//     nouvelle entité d'audit n'apparaît à un opérateur que si on l'ajoute ici.

const prisma = require('../config/prisma');
const { peut } = require('../config/rbac');
const { getAccessibleProjetIds, projetScopeWhere } = require('./access');

// Jamais dans le flux : données de sécurité (connexions, échecs).
const ENTITES_HORS_FLUX = ['Auth'];

// Administration des comptes : réservée à qui détient `administration`.
const ENTITES_ADMIN = ['User', 'MembreProjet'];

// Référentiels partagés par tous les projets : aucune donnée de projet dedans.
const ENTITES_COMMUNES = [
  'TypeMethodeCollecte', 'TaxonomieSpecimen', 'TaxonomieHote',
  'SolutionConservation', 'TypeEnvironnement', 'TypeHabitat',
  'TypeAutreSpecimen', 'PathogeneCible', 'Personnel',
];

// Entité d'audit → modèle Prisma et chemin de relations jusqu'à la mission.
const CHEMINS = {
  Mission:         { modele: 'mission',         chemin: [] },
  Localite:        { modele: 'localite',        chemin: ['mission'] },
  MethodeCollecte: { modele: 'methodeCollecte', chemin: ['localite', 'mission'] },
  Hote:            { modele: 'hote',            chemin: ['methode', 'localite', 'mission'] },
  Container:       { modele: 'container',       chemin: ['mission'] },
  Moustique:       { modele: 'moustique',       chemin: ['localite', 'mission'] },
  Tique:           { modele: 'tique',           chemin: ['localite', 'mission'] },
  Puce:            { modele: 'puce',            chemin: ['localite', 'mission'] },
  Phlebotome:      { modele: 'phlebotome',      chemin: ['localite', 'mission'] },
  Culicoide:       { modele: 'culicoide',       chemin: ['localite', 'mission'] },
  AutreSpecimen:   { modele: 'autreSpecimen',   chemin: ['localite', 'mission'] },
};

/**
 * Clause `where` Prisma sur audit_logs pour le flux de cet utilisateur, ou
 * `null` s'il n'a pas de flux du tout. N'exclut PAS ses propres actions : c'est
 * l'affaire de l'appelant.
 */
async function filtreActivite(user) {
  if (!peut(user.role, 'activite.suivre')) return null;

  const exclues = peut(user.role, 'administration')
    ? ENTITES_HORS_FLUX
    : [...ENTITES_HORS_FLUX, ...ENTITES_ADMIN];

  const projetIds = await getAccessibleProjetIds(user.id, user.role);
  if (projetIds === null) return { entity: { notIn: exclues } };

  // Rôle cloisonné : les identifiants rattachés à ses projets, entité par
  // entité. Une ligne supprimée depuis ne se rattache plus à rien et sort du
  // flux — préférable à la montrer sans pouvoir vérifier à qui elle appartient.
  const parEntite = await Promise.all(Object.entries(CHEMINS).map(async ([entity, { modele, chemin }]) => {
    if (projetIds.length === 0) return null;
    const lignes = await prisma[modele].findMany({ where: projetScopeWhere(chemin, projetIds), select: { id: true } });
    return lignes.length ? { entity, entityId: { in: lignes.map((l) => l.id) } } : null;
  }));

  return {
    OR: [
      { entity: { in: ENTITES_COMMUNES } },
      ...(projetIds.length ? [{ entity: 'Projet', entityId: { in: projetIds } }] : []),
      ...parEntite.filter(Boolean),
    ],
  };
}

module.exports = { filtreActivite, ENTITES_HORS_FLUX, ENTITES_ADMIN, ENTITES_COMMUNES };
