// Quelles méthodes de collecte servent à quel type de spécimen (2026-12-02).
//
// Sert à filtrer la cascade mission → localité → méthode des formulaires de
// saisie : en saisissant une tique, on ne veut voir que les missions de
// terrain où l'on a collecté des tiques.
//
// Provisoire : la correspondance est écrite ici en dur, faute de colonne dans
// le référentiel TypeMethodeCollecte. À remplacer par une donnée du
// dictionnaire (option B) lors de la prochaine migration de schéma ; ajouter
// ici tout nouveau type de méthode servant aux tiques d'ici là.
//
// Une localité ou une méthode qui porte DÉJÀ des spécimens du type reste
// toujours visible, même si sa méthode n'est pas listée : on ne cache jamais
// des données existantes (ex. une tique rattachée à un piège CDC).

const CODES_PAR_SPECIMEN = {
  tique: ['PRISE-HOTE', 'DRAGGING', 'PIEGE-CO2', 'PIEGE-RG', 'ZP-DP'],
};

// Nom de la relation Prisma vers les spécimens, sur Localite et MethodeCollecte.
const RELATION = { tique: 'tiques' };

const gere = (type) => Boolean(CODES_PAR_SPECIMEN[type]);

const methodeWhere = (type) => ({
  OR: [
    { typeMethode: { code: { in: CODES_PAR_SPECIMEN[type] } } },
    { [RELATION[type]]: { some: {} } },
  ],
});

const localiteWhere = (type) => ({
  OR: [
    { methodes: { some: methodeWhere(type) } },
    { [RELATION[type]]: { some: {} } },
  ],
});

const missionWhere = (type) => ({ localites: { some: localiteWhere(type) } });

/** Ajoute le filtre à un `where` Prisma (via AND, pour ne pas écraser un OR de recherche). */
const filtrer = (where, type, construire) => {
  if (!gere(type)) return where;
  where.AND = [...(where.AND || []), construire(type)];
  return where;
};

module.exports = {
  CODES_PAR_SPECIMEN,
  filtrerMissions:  (where, type) => filtrer(where, type, missionWhere),
  filtrerLocalites: (where, type) => filtrer(where, type, localiteWhere),
  filtrerMethodes:  (where, type) => filtrer(where, type, methodeWhere),
};
