// backend/prisma/seed.js
// Seed des référentiels du Dictionnaire de données + compte admin.

// Le client vient du singleton de l'application, et non d'un `new
// PrismaClient()` local : depuis Prisma 7, le client EXIGE un adaptateur de
// pilote, que `src/config/prisma.js` est seul à construire (avec le
// chargement de `.env` qui va avec). Le seed a donc cessé de démarrer le
// 2026-09-21 — « PrismaClient was instantiated without any options » — sans
// que personne le voie : il ne sert qu'aux installations neuves, et la prod
// avait été semée avant la montée de version.
const prisma = require('../src/config/prisma');
const bcrypt = require('bcryptjs');

// ----------------------------------------------------------------
//  Helpers
// ----------------------------------------------------------------
// Niveaux où un nom doit être unique sur TOUT l'arbre (même type), pas
// seulement sous le même parent. Règle unique du projet, déjà appliquée par
// taxonomieSpecimens.controller.js, taxonomieHotes.controller.js et
// scripts/import-taxo.js — le seed était le seul à s'en écarter.
//
// Conséquence du décalage (constatée en production le 2026-09-08) : le
// dictionnaire du taxonomiste ne renseigne aucune sous-famille, donc
// import-taxo crée « Aedes » sous la famille Culicidae ; le seed le cherchait
// ensuite sous la sous-famille Culicinae, ne le trouvait pas, et en créait un
// SECOND. Résultat : un même genre présent deux fois dans l'arbre, et les
// spécimens répartis entre les deux branches — 318 moustiques éclatés sur
// deux « Culex », deux « Aedes », deux « Anopheles ».
const GLOBAL_UNIQUE_LEVELS = ['ordre', 'famille', 'sous_famille', 'genre', 'sous_genre'];

const rechercheNoeud = (niveau, nom, parentId, extra = {}) =>
  (GLOBAL_UNIQUE_LEVELS.includes(niveau)
    ? { niveau, nom: { equals: nom, mode: 'insensitive' }, ...extra }
    : { niveau, nom, parentId: parentId ?? null });

async function upsertSpecimenNode({ niveau, nom, parentId, type, auteur, annee, nomCommun }) {
  const existing = await prisma.taxonomieSpecimen.findFirst({
    where: rechercheNoeud(niveau, nom, parentId, { type }),
  });
  if (existing) return existing;
  return prisma.taxonomieSpecimen.create({
    data: { niveau, nom, parentId: parentId ?? null, type, auteur, annee, nomCommun },
  });
}

async function upsertHoteNode({ niveau, nom, parentId, nomCommun }) {
  const existing = await prisma.taxonomieHote.findFirst({
    where: rechercheNoeud(niveau, nom, parentId),
  });
  if (existing) return existing;
  return prisma.taxonomieHote.create({
    data: { niveau, nom, parentId: parentId ?? null, nomCommun },
  });
}

async function main() {
  console.log('Démarrage du seed...');

  // ============================================================
  //  COMPTE ADMIN
  // ============================================================
  // Mot de passe admin : configurable via SEED_ADMIN_PASSWORD (recommandé en prod).
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'Admin1234!';
  if (!process.env.SEED_ADMIN_PASSWORD) {
    console.warn('⚠️  SEED_ADMIN_PASSWORD non défini — mot de passe admin par défaut utilisé. À CHANGER dès la première connexion.');
  }
  const passwordHash = await bcrypt.hash(adminPassword, 10);
  await prisma.user.upsert({
    where:  { email: 'andrianinar@pasteur.mg' },
    update: {},
    create: {
      nom: 'Andrianina', prenom: 'Henintsoa',
      email: 'andrianinar@pasteur.mg',
      passwordHash, role: 'admin', actif: true,
    },
  });
  console.log('Compte admin OK');

  // ============================================================
  //  TAXONOMIE SPÉCIMENS (hiérarchique)
  // ============================================================

  // --- Moustiques : Diptera → Culicidae → Anophelinae/Culicinae → genres → espèces
  const dipteraMoustique = await upsertSpecimenNode({ niveau: 'ordre', nom: 'Diptera', type: 'moustique' });
  const culicidae        = await upsertSpecimenNode({ niveau: 'famille', nom: 'Culicidae', parentId: dipteraMoustique.id, type: 'moustique' });
  const anophelinae      = await upsertSpecimenNode({ niveau: 'sous_famille', nom: 'Anophelinae', parentId: culicidae.id, type: 'moustique' });
  const culicinae        = await upsertSpecimenNode({ niveau: 'sous_famille', nom: 'Culicinae',   parentId: culicidae.id, type: 'moustique' });

  const anopheles  = await upsertSpecimenNode({ niveau: 'genre', nom: 'Anopheles', parentId: anophelinae.id, type: 'moustique' });
  const aedes      = await upsertSpecimenNode({ niveau: 'genre', nom: 'Aedes',     parentId: culicinae.id,   type: 'moustique' });
  const culex      = await upsertSpecimenNode({ niveau: 'genre', nom: 'Culex',     parentId: culicinae.id,   type: 'moustique' });
  const mansonia   = await upsertSpecimenNode({ niveau: 'genre', nom: 'Mansonia',  parentId: culicinae.id,   type: 'moustique' });

  await upsertSpecimenNode({ niveau: 'espece', nom: 'gambiae',         parentId: anopheles.id, type: 'moustique', auteur: 'Giles',     annee: 1902 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'arabiensis',      parentId: anopheles.id, type: 'moustique', auteur: 'Patton',    annee: 1905 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'funestus',        parentId: anopheles.id, type: 'moustique', auteur: 'Giles',     annee: 1900 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'mascarensis',     parentId: anopheles.id, type: 'moustique', auteur: 'De Meillon', annee: 1947 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'aegypti',         parentId: aedes.id,     type: 'moustique', auteur: 'Linnaeus',  annee: 1762 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'albopictus',      parentId: aedes.id,     type: 'moustique', auteur: 'Skuse',     annee: 1894 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'quinquefasciatus',parentId: culex.id,     type: 'moustique', auteur: 'Say',       annee: 1823 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'antennatus',      parentId: culex.id,     type: 'moustique', auteur: 'Becker',    annee: 1903 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'uniformis',       parentId: mansonia.id,  type: 'moustique', auteur: 'Theobald',  annee: 1901 });

  // --- Tiques : Ixodida → Ixodidae → genres → espèces
  const ixodida    = await upsertSpecimenNode({ niveau: 'ordre',   nom: 'Ixodida',  type: 'tique' });
  const ixodidae   = await upsertSpecimenNode({ niveau: 'famille', nom: 'Ixodidae', parentId: ixodida.id, type: 'tique' });
  const amblyomma  = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Amblyomma',     parentId: ixodidae.id, type: 'tique' });
  const rhipiceph  = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Rhipicephalus', parentId: ixodidae.id, type: 'tique' });
  const haemaphys  = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Haemaphysalis', parentId: ixodidae.id, type: 'tique' });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'variegatum', parentId: amblyomma.id, type: 'tique', auteur: 'Fabricius',   annee: 1794 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'microplus',  parentId: rhipiceph.id, type: 'tique', auteur: 'Canestrini',  annee: 1888 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'sanguineus', parentId: rhipiceph.id, type: 'tique', auteur: 'Latreille',   annee: 1806 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'leachi',     parentId: haemaphys.id, type: 'tique', auteur: 'Audouin',     annee: 1826 });

  // --- Puces : Siphonaptera → Pulicidae/Ceratophyllidae → genres → espèces
  const siphonaptera   = await upsertSpecimenNode({ niveau: 'ordre',   nom: 'Siphonaptera', type: 'puce' });
  const pulicidae      = await upsertSpecimenNode({ niveau: 'famille', nom: 'Pulicidae',       parentId: siphonaptera.id, type: 'puce' });
  const ceratophyll    = await upsertSpecimenNode({ niveau: 'famille', nom: 'Ceratophyllidae', parentId: siphonaptera.id, type: 'puce' });
  const xenopsylla     = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Xenopsylla',  parentId: pulicidae.id,    type: 'puce' });
  const pulex          = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Pulex',       parentId: pulicidae.id,    type: 'puce' });
  const ctenocephalides= await upsertSpecimenNode({ niveau: 'genre',   nom: 'Ctenocephalides', parentId: pulicidae.id, type: 'puce' });
  const synosternus    = await upsertSpecimenNode({ niveau: 'genre',   nom: 'Synosternus', parentId: pulicidae.id,    type: 'puce' });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'cheopis',  parentId: xenopsylla.id,      type: 'puce', auteur: 'Rothschild', annee: 1903 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'brasiliensis', parentId: xenopsylla.id,  type: 'puce', auteur: 'Baker',      annee: 1904 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'irritans', parentId: pulex.id,           type: 'puce', auteur: 'Linnaeus',   annee: 1758 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'felis',    parentId: ctenocephalides.id, type: 'puce', auteur: 'Bouché',     annee: 1835 });
  await upsertSpecimenNode({ niveau: 'espece', nom: 'pallidus', parentId: synosternus.id,     type: 'puce', auteur: 'Taschenberg', annee: 1880 });

  console.log('Taxonomie spécimens OK');

  // ============================================================
  //  TAXONOMIE HÔTES (Madagascar — mammifères, oiseaux)
  // ============================================================
  const rodentia       = await upsertHoteNode({ niveau: 'ordre',   nom: 'Rodentia' });
  const muridae        = await upsertHoteNode({ niveau: 'famille', nom: 'Muridae', parentId: rodentia.id });
  const rattus         = await upsertHoteNode({ niveau: 'genre',   nom: 'Rattus', parentId: muridae.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'rattus',     parentId: rattus.id, nomCommun: 'Rat noir' });
  await upsertHoteNode({ niveau: 'espece', nom: 'norvegicus', parentId: rattus.id, nomCommun: 'Rat brun (surmulot)' });

  const nesomyidae = await upsertHoteNode({ niveau: 'famille', nom: 'Nesomyidae', parentId: rodentia.id });
  const nesomys    = await upsertHoteNode({ niveau: 'genre',   nom: 'Nesomys',    parentId: nesomyidae.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'rufus', parentId: nesomys.id, nomCommun: 'Rat rouge de Madagascar' });

  const chiroptera = await upsertHoteNode({ niveau: 'ordre',   nom: 'Chiroptera' });
  const pteropodid = await upsertHoteNode({ niveau: 'famille', nom: 'Pteropodidae', parentId: chiroptera.id });
  const pteropus   = await upsertHoteNode({ niveau: 'genre',   nom: 'Pteropus',     parentId: pteropodid.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'rufus', parentId: pteropus.id, nomCommun: 'Roussette de Madagascar' });

  const artiodactyla = await upsertHoteNode({ niveau: 'ordre',   nom: 'Artiodactyla' });
  const bovidae      = await upsertHoteNode({ niveau: 'famille', nom: 'Bovidae', parentId: artiodactyla.id });
  const bos          = await upsertHoteNode({ niveau: 'genre',   nom: 'Bos',     parentId: bovidae.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'indicus', parentId: bos.id, nomCommun: 'Zébu' });
  await upsertHoteNode({ niveau: 'espece', nom: 'taurus',  parentId: bos.id, nomCommun: 'Bovin domestique' });

  const afrosoricida = await upsertHoteNode({ niveau: 'ordre',   nom: 'Afrosoricida' });
  const tenrecidae   = await upsertHoteNode({ niveau: 'famille', nom: 'Tenrecidae', parentId: afrosoricida.id });
  const tenrec       = await upsertHoteNode({ niveau: 'genre',   nom: 'Tenrec',     parentId: tenrecidae.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'ecaudatus', parentId: tenrec.id, nomCommun: 'Tanrec commun' });

  const carnivora    = await upsertHoteNode({ niveau: 'ordre',   nom: 'Carnivora' });
  const canidae      = await upsertHoteNode({ niveau: 'famille', nom: 'Canidae', parentId: carnivora.id });
  const canis        = await upsertHoteNode({ niveau: 'genre',   nom: 'Canis',   parentId: canidae.id });
  await upsertHoteNode({ niveau: 'espece', nom: 'familiaris', parentId: canis.id, nomCommun: 'Chien domestique' });
  console.log('Taxonomie hôtes OK');

  // ============================================================
  //  TYPES DE MÉTHODE DE COLLECTE
  // ============================================================
  // Codes alignés sur le référentiel réellement exploité (2026-09-04).
  //
  // Le seed proposait CDC-LT, BG-SENT et GITES — la famille « canonique SOP »
  // ajoutée le 2026-08-12, qui n'a jamais porté la moindre donnée et avait été
  // supprimée de la base. Les données utilisent CDC, BG et LC. Une installation
  // neuve n'aurait donc eu AUCUN des codes que les fichiers d'import emploient,
  // et aurait ressuscité les trois écartés.
  //
  // Les libellés reprennent ceux de la base existante, y compris quand ils sont
  // en majuscules anglaises : un seed doit reproduire l'installation de
  // référence, pas en inventer une variante. Leur harmonisation est une
  // décision à part, à appliquer des deux côtés en même temps.
  const typesMethode = [
    { code: 'CDC',      nom: 'CDC_LIGHT_TRAP',           description: 'Piège lumineux CDC pour moustiques adultes' },
    { code: 'BG',       nom: 'BIOGENTS_TRAP',            description: 'Piège à appât olfactif pour Aedes (BG-Sentinel)' },
    { code: 'HLC',      nom: 'HUMAN_LANDING_CATCH',      description: 'Capture sur appât humain — protocole HLC' },
    { code: 'RES-IND',  nom: 'Capture au repos intérieur', description: 'Aspiration de moustiques au repos en intérieur' },
    { code: 'LC',       nom: 'LARVAL_COLLECTION',        description: 'Prospection de gîtes larvaires — recherche de larves dans les collections d\'eau' },
    { code: 'DRAGGING', nom: 'Drag/Flagging',            description: 'Collecte de tiques au tissu (drapeau)' },
    { code: 'PIEGE-CO2',nom: 'Piège CO2',                description: 'Piège à CO2 pour tiques et moustiques' },
    { code: 'PRISE-HOTE', nom: 'Collecte sur hôte',      description: 'Collecte directe d\'ectoparasites sur l\'animal' },
    { code: 'PIEGE-RG', nom: 'Piège à rongeurs',         description: 'Capture-vivant de rongeurs hôtes (Sherman, BTS)' },
    { code: 'ZP-DP',    nom: 'Zebu Park / Dog Perk',     description: 'Collecte dans un enclos à zébus (Zebu Park) ou à chiens (Dog Perk)' },
    { code: 'DN',       nom: 'DOUBLE_NET',               description: 'Capture sans contact direct à l\'aide de deux moustiquaires' },
    { code: 'NC',       nom: 'NET_CATCH',                description: 'Capture sur moustiquaires après une période de repos' },
    // PMT et non MHT : les deux codes désignaient le même piège, MHT a été
    // supprimé le 2026-09-02 au profit de PMT, le seul que les données
    // utilisent. Sans ce changement, le prochain seed recréerait MHT.
    { code: 'PMT',      nom: 'MUIRHEAD THOMPSON WELL',   description: 'Puits aménagé pour capture avec hôte protégé' },
    { code: 'OVITRAP',  nom: 'Ovitrap',                  description: 'Piège-pondoir pour la collecte d\'œufs de moustiques (Aedes)' },
    { code: 'ET',       nom: 'Lieu d\'élevage',          description: 'Site d\'élevage utilisé comme lieu de capture d\'insectes' },
    { code: 'PYR',      nom: 'Pyrethrum Spray Catch',    description: 'Méthode chimique de capture des insectes à l\'intérieur des habitations' },
    { code: 'AUTRE-METHODE', nom: 'Autre',               description: 'Méthode de capture non listée (code SOP : Other) — préciser en remarque' },
  ];
  // Pièges de nuit : la date de pose est la veille de la date de collecte
  // (cf. src/utils/nuitPiege.js, migration 20261210110000_methode_nocturne).
  const NOCTURNES = new Set(['CDC', 'BG', 'HLC', 'DN', 'PMT', 'ZP-DP', 'PIEGE-CO2', 'BTS', 'SHERMAN', 'PIEGE-RG']);
  for (const t of typesMethode) {
    await prisma.typeMethodeCollecte.upsert({
      where: { code: t.code }, update: {}, create: { ...t, nocturne: NOCTURNES.has(t.code) },
    });
  }
  console.log('Types de méthode OK');

  // ============================================================
  //  SOLUTIONS DE CONSERVATION
  // ============================================================
  const solutions = [
    { nom: 'Ethanol 70%',   description: 'Conservation standard pour PCR',  temperature: 'Ambiante' },
    { nom: 'Ethanol 95%',   description: 'Conservation morphologique',      temperature: 'Ambiante' },
    { nom: 'RNAlater',      description: 'Stabilisation ARN',               temperature: '-20°C' },
    { nom: 'Azote liquide', description: 'Cryoconservation long terme',     temperature: '-196°C' },
    { nom: 'Sec (épingle)', description: 'Conservation entomologique sèche', temperature: 'Ambiante' },
    { nom: 'Silica gel',    description: 'Dessiccation rapide',             temperature: 'Ambiante' },
    { nom: 'Trizol', description: 'Stabilisation ARN (code SOP : TZ)', temperature: '-20°C' },
    { nom: 'Dry',    description: 'Conservation à sec, hors épinglage (code SOP : D)', temperature: 'Ambiante' },
    { nom: 'Autre',  description: 'Solution non listée (code SOP : Other) — préciser en remarque', temperature: null },
  ];
  for (const s of solutions) {
    await prisma.solutionConservation.upsert({
      where: { nom: s.nom }, update: {}, create: s,
    });
  }
  console.log('Solutions de conservation OK');

  // ============================================================
  //  TYPES D'ENVIRONNEMENT
  // ============================================================
  const environnements = [
    { nom: 'Urbain',       description: 'Zone urbaine dense' },
    { nom: 'Péri-urbain',  description: 'Zone de transition urbain/rural' },
    { nom: 'Rural',        description: 'Zone agricole et villageoise' },
    { nom: 'Forêt',        description: 'Massif forestier (primaire ou secondaire)' },
    { nom: 'Savane',       description: 'Savane herbeuse ou arbustive' },
    { nom: 'Mangrove',     description: 'Zone côtière de mangrove' },
    { nom: 'Côtier',       description: 'Littoral, plage, dunes' },
  ];
  for (const e of environnements) {
    await prisma.typeEnvironnement.upsert({ where: { nom: e.nom }, update: {}, create: e });
  }
  console.log('Types environnement OK');

  // ============================================================
  //  TYPES D'HABITAT
  // ============================================================
  const habitats = [
    { nom: 'Intra-domiciliaire',   description: 'À l\'intérieur d\'une habitation' },
    { nom: 'Péri-domiciliaire',    description: 'À proximité immédiate d\'une habitation' },
    { nom: 'Extra-domiciliaire',   description: 'Hors zone d\'habitation' },
    { nom: 'Rizière',              description: 'Champ de riz inondé' },
    { nom: 'Étable / Enclos',      description: 'Bâtiment d\'élevage' },
    { nom: 'Forêt galerie',        description: 'Forêt en bordure de cours d\'eau' },
    { nom: 'Trou d\'arbre',        description: 'Cavité d\'arbre (gîte larvaire)' },
    { nom: 'Récipient artificiel', description: 'Conteneur (gîte larvaire d\'Aedes)' },
    { nom: 'Mare / collection d\'eau', description: 'Étendue d\'eau stagnante' },
  ];
  for (const h of habitats) {
    await prisma.typeHabitat.upsert({ where: { nom: h.nom }, update: {}, create: h });
  }
  console.log('Types habitat OK');

  // ============================================================
  //  TYPES D'« AUTRES SPÉCIMENS »
  // ============================================================
  // Ce référentiel était VIDE — dev comme prod — alors que
  // `AutreSpecimen.typeSpecimenId` est obligatoire : personne ne pouvait donc
  // créer un autre spécimen, et c'est probablement pour ça que l'absence de
  // ce type dans la recherche n'avait jamais été signalée (constaté le
  // 2026-09-24).
  //
  // La liste suit l'intention d'origine du modèle — le schéma titre déjà
  // « SPÉCIMENS — AUTRES (Phlébotomes, Culicoïdes, etc.) » — et ne retient que
  // des familles RÉELLEMENT présentes dans Dico_Taxo.xlsx, avec le nombre de
  // lignes qu'elles y occupent. C'est un référentiel CRUD : ces valeurs se
  // modifient et se désactivent depuis Dictionnaire → Types d'autres
  // spécimens, sans toucher au code.
  const typesAutreSpecimen = [
    { code: 'PHLEBOTOME',  nom: 'Phlébotome',              description: 'Psychodidae, sous-famille Phlebotominae — vecteurs des leishmanioses (938 lignes au dictionnaire)' },
    { code: 'CULICOIDES',  nom: 'Culicoïde',               description: 'Ceratopogonidae, genre Culicoides — vecteurs d\'arbovirus animaux (1 683 lignes)' },
    { code: 'SIMULIE',     nom: 'Simulie',                 description: 'Simuliidae — vecteurs de l\'onchocercose (323 lignes)' },
    { code: 'TABANIDE',    nom: 'Taon',                    description: 'Tabanidae — vecteurs mécaniques (520 lignes)' },
    { code: 'GLOSSINE',    nom: 'Glossine (mouche tsé-tsé)', description: 'Glossinidae — vecteurs des trypanosomoses (44 lignes)' },
    { code: 'REDUVE',      nom: 'Réduve hématophage',      description: 'Reduviidae — triatomes et apparentés (513 lignes)' },
    { code: 'PUNAISE_LIT', nom: 'Punaise de lit',          description: 'Cimicidae (42 lignes)' },
    { code: 'POU',         nom: 'Pou',                     description: 'Phthiraptera — poux et morpions' },
    { code: 'ACARIEN',     nom: 'Acarien',                 description: 'Acaridida — trombiculidés, dermanyssidés, etc.' },
    { code: 'AUTRE',       nom: 'Autre arthropode',        description: 'À préciser dans les notes ou les attributs du spécimen' },
  ];
  for (const ts of typesAutreSpecimen) {
    await prisma.typeAutreSpecimen.upsert({ where: { code: ts.code }, update: {}, create: ts });
  }
  console.log('Types autres spécimens OK');

  // ── Pathogènes cibles ──────────────────────────────────────
  const pathogenes = [
    { code: 'PLASMO_FALCIPARUM', nom: 'Plasmodium falciparum', famille: 'Plasmodiidae',      typeOrg: 'parasite', typeAN: 'adn' },
    { code: 'PLASMO_VIVAX',      nom: 'Plasmodium vivax',      famille: 'Plasmodiidae',      typeOrg: 'parasite', typeAN: 'adn' },
    { code: 'PLASMO_MALARIAE',   nom: 'Plasmodium malariae',   famille: 'Plasmodiidae',      typeOrg: 'parasite', typeAN: 'adn' },
    { code: 'PLASMO_OVALE',      nom: 'Plasmodium ovale',      famille: 'Plasmodiidae',      typeOrg: 'parasite', typeAN: 'adn' },
    { code: 'DENGUE',            nom: 'Virus Dengue (DENV)',   famille: 'Flaviviridae',      typeOrg: 'virus',    typeAN: 'arn' },
    { code: 'ZIKA',              nom: 'Virus Zika (ZIKV)',     famille: 'Flaviviridae',      typeOrg: 'virus',    typeAN: 'arn' },
    { code: 'CHIKV',             nom: 'Chikungunya (CHIKV)',   famille: 'Togaviridae',       typeOrg: 'virus',    typeAN: 'arn' },
    { code: 'RIFTVALLEY',        nom: 'Fièvre de la Vallée du Rift (RVFV)', famille: 'Phenuiviridae', typeOrg: 'virus', typeAN: 'arn' },
    { code: 'WNV',               nom: 'West Nile Virus (WNV)', famille: 'Flaviviridae',      typeOrg: 'virus',    typeAN: 'arn' },
    { code: 'YERSINIA_PESTIS',   nom: 'Yersinia pestis',       famille: 'Yersiniaceae',      typeOrg: 'bacterie', typeAN: 'adn' },
    { code: 'BARTONELLA',        nom: 'Bartonella spp.',        famille: 'Bartonellaceae',    typeOrg: 'bacterie', typeAN: 'adn' },
    { code: 'BORRELIA',          nom: 'Borrelia spp.',          famille: 'Spirochaetaceae',   typeOrg: 'bacterie', typeAN: 'adn' },
    { code: 'RICKETTSIA',        nom: 'Rickettsia spp.',        famille: 'Rickettsiaceae',    typeOrg: 'bacterie', typeAN: 'adn' },
    { code: 'WUCHERERIA',        nom: 'Wuchereria bancrofti',   famille: 'Onchocercidae',     typeOrg: 'parasite', typeAN: 'adn' },
    { code: 'COI_BARCODING',     nom: 'COI — Barcoding espèce', famille: null,               typeOrg: 'marqueur', typeAN: 'adn', description: 'Identification moléculaire d\'espèce (COI 658 bp)' },
    { code: 'ITS2',              nom: 'ITS2 — Identification',  famille: null,               typeOrg: 'marqueur', typeAN: 'adn', description: 'Marqueur ITS2 pour identification d\'espèce' },
  ];
  for (const p of pathogenes) {
    await prisma.pathogeneCible.upsert({ where: { code: p.code }, update: {}, create: p });
  }
  console.log('Pathogènes cibles OK');

  console.log('\nSeed terminé avec succès !');
  console.log('Connexion : andrianinar@pasteur.mg / Admin1234!');
}

main()
  .catch((err) => {
    console.error('Erreur seed :', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
