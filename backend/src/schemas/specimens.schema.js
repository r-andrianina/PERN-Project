const { z } = require('zod');

const sexeEnum   = z.enum(['M', 'F', 'inconnu']).default('inconnu');
// Statut sanguin SOP : N (Non gorgé) / G (Gorgé) / Gr (Gravide) / SGr (Semi-gravide) / NC (Not collected)
// Moustiques : gravide / semi-gravide ont un sens (développement des œufs).
const STATUT_SANGUIN_MOUSTIQUE = ['N', 'G', 'Gr', 'SGr', 'NC'];
// Tiques (2026-12-02) : à jeun, partiellement gorgée, gorgée. Gravide n'a pas
// cours ; « partiellement » compte, car un mâle ou une femelle en cours de
// repas n'est ni à jeun ni gonflé.
const GORGEMENT_TIQUE = ['N', 'PG', 'G', 'NC'];
// Union, pour la recherche et les valeurs déjà en base.
const STATUT_SANGUIN = [...new Set([...STATUT_SANGUIN_MOUSTIQUE, ...GORGEMENT_TIQUE])];
// Tranche horaire de capture (protocoles horodatés type HLC) — miroir de
// l'enum Prisma TrancheHoraire, une nuit 18h→6h tranchée heure par heure.
const TRANCHE_HORAIRE = [
  'h18_19', 'h19_20', 'h20_21', 'h21_22', 'h22_23', 'h23_00',
  'h00_01', 'h01_02', 'h02_03', 'h03_04', 'h04_05', 'h05_06',
];
const stadeStr   = z.string().max(50).optional().nullable();
const intId      = z.coerce.number().int().positive();
const optIntId   = intId.optional().nullable();
const dateStr    = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable();
const idTerrain  = z.string().max(50).optional().nullable();
const insertMode = z.enum(['single', 'split']).default('single');

// Variantes sans .default() pour les schémas update* : sous Zod v4,
// .partial() sur un champ .default() réinjecte la valeur par défaut pour
// les clés absentes, ce qui écrase silencieusement les valeurs existantes.
const sexeEnumOpt = z.enum(['M', 'F', 'inconnu']).optional();
const nombreOpt   = z.coerce.number().int().positive().optional();

// Provenance de l'identification (audit 2026-12-09) : qui (fiche Personnel),
// comment, quand. Pas de .default() (cf. ci-dessus) et '' → null, sinon
// z.enum refuse la valeur vide d'un <select> non choisi.
const METHODES_IDENTIFICATION = ['morphologique', 'moleculaire', 'non_precisee'];
const vide = (v) => (v === '' ? null : v);
const champsIdentification = {
  identifieParId:        z.preprocess(vide, optIntId),
  methodeIdentification: z.preprocess(vide, z.enum(METHODES_IDENTIFICATION).optional().nullable()),
  dateIdentification:    z.preprocess(vide, dateStr),
};

// ── Moustique ─────────────────────────────────────────────────
const createMoustique = z.object({
  methodeId:      intId,
  taxonomieId:    intId,
  idTerrain,
  nombre:         z.coerce.number().int().positive().default(1),
  sexe:           sexeEnum,
  stade:          stadeStr,
  // Parité binaire : a-t-elle déjà pondu ? (dissection ovarienne, Detinova)
  // Renommage du 2026-09-02 : 'Nulle'/'Multi' → 'Nullipare'/'Pare'. Avec deux
  // valeurs seulement, "Multi(pare)" était faux — une femelle ayant pondu une
  // seule fois est paucipare, pas multipare.
  parite:         z.enum(['Nullipare', 'Pare']).optional().nullable(),
  // Défaut NC (2026-12-09) : un repas non saisi n'est pas « à jeun ».
  repasSang:      z.enum(STATUT_SANGUIN_MOUSTIQUE).default('NC'),
  organePreleve:  z.string().max(100).optional().nullable(),
  trancheHoraire: z.enum(TRANCHE_HORAIRE).optional().nullable(),
  solutionId:     optIntId,
  containerId:    optIntId,
  position:       z.string().max(10).optional().nullable(),
  insertMode,
  dateCollecte:   dateStr,
  notes:          z.string().max(5000).optional().nullable(),
  ...champsIdentification,
});

const updateMoustique = createMoustique
  .omit({ methodeId: true, insertMode: true })
  .partial()
  .extend({ sexe: sexeEnumOpt, nombre: nombreOpt, repasSang: z.enum(STATUT_SANGUIN_MOUSTIQUE).optional() })
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

// ── Tique ─────────────────────────────────────────────────────
const createTique = z.object({
  methodeId:       intId,
  hoteId:          optIntId,
  taxonomieId:     intId,
  idTerrain,
  nombre:          z.coerce.number().int().positive().default(1),
  sexe:            sexeEnum,
  stade:           stadeStr,
  gorge:           z.enum(GORGEMENT_TIQUE).default('NC'),
  partieCorpsHote: z.string().max(100).optional().nullable(),
  solutionId:      optIntId,
  containerId:     optIntId,
  position:        z.string().max(10).optional().nullable(),
  insertMode,
  dateCollecte:    dateStr,
  notes:           z.string().max(5000).optional().nullable(),
  ...champsIdentification,
});

const updateTique = createTique
  .omit({ methodeId: true, insertMode: true })
  .partial()
  .extend({ sexe: sexeEnumOpt, nombre: nombreOpt, gorge: z.enum(STATUT_SANGUIN).optional() })
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

// ── Puce ──────────────────────────────────────────────────────
const createPuce = z.object({
  methodeId:    intId,
  hoteId:       optIntId,
  taxonomieId:  intId,
  idTerrain,
  nombre:       z.coerce.number().int().positive().default(1),
  sexe:         sexeEnum,
  stade:        stadeStr,
  solutionId:   optIntId,
  containerId:  optIntId,
  position:     z.string().max(10).optional().nullable(),
  insertMode,
  dateCollecte: dateStr,
  notes:        z.string().max(5000).optional().nullable(),
  ...champsIdentification,
});

const updatePuce = createPuce
  .omit({ methodeId: true, insertMode: true })
  .partial()
  .extend({ sexe: sexeEnumOpt, nombre: nombreOpt })
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

// ── Phlébotome (table propre depuis le 2026-12-04) ────────────
// Aspect de l'abdomen d'une femelle (enum EtatAbdominal du schéma Prisma).
const ETAT_ABDOMINAL = ['a_jeun', 'gorge', 'semi_gravide', 'gravide'];
const etatAbdominal  = z.enum(ETAT_ABDOMINAL).optional().nullable();

const champsPhlebotome = {
  methodeId:     intId,
  taxonomieId:   intId,
  idTerrain,
  nombre:        z.coerce.number().int().positive().default(1),
  sexe:          sexeEnum,
  stade:         stadeStr,
  etatAbdominal,
  montage:       z.boolean().optional().nullable(),
  solutionId:    optIntId,
  containerId:   optIntId,
  position:      z.string().max(10).optional().nullable(),
  insertMode,
  dateCollecte:  dateStr,
  notes:         z.string().max(5000).optional().nullable(),
  ...champsIdentification,
};

// L'état abdominal n'a de sens que pour une femelle. Pour une MISE À JOUR,
// la règle se vérifie contre la fiche existante (cf. phlebotomes.routes.js).
const MSG_ETAT_MALE = "L'état abdominal ne concerne que les femelles";
const createPhlebotome = z.object(champsPhlebotome)
  .refine((d) => !(d.sexe === 'M' && d.etatAbdominal), { message: MSG_ETAT_MALE, path: ['etatAbdominal'] });

const updatePhlebotome = z.object(champsPhlebotome)
  .omit({ methodeId: true, insertMode: true })
  .partial()
  .extend({ sexe: sexeEnumOpt, nombre: nombreOpt })
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

// ── Culicoides (table propre depuis le 2026-12-04) ────────────
// Statut abdominal d'une femelle, classification de Dyce (1969) — enum
// StatutAbdominalCulicoide du schéma Prisma.
const STATUT_ABDOMINAL_CULICOIDE = ['nullipare', 'pare', 'gorgee', 'gravide'];
const MSG_STATUT_MALE = 'Le statut abdominal ne concerne que les femelles';

const { etatAbdominal: _etat, ...champsCommuns } = champsPhlebotome;
const champsCulicoide = {
  ...champsCommuns,
  statutAbdominal: z.enum(STATUT_ABDOMINAL_CULICOIDE).optional().nullable(),
};

const createCulicoide = z.object(champsCulicoide)
  .refine((d) => !(d.sexe === 'M' && d.statutAbdominal), { message: MSG_STATUT_MALE, path: ['statutAbdominal'] });

const updateCulicoide = z.object(champsCulicoide)
  .omit({ methodeId: true, insertMode: true })
  .partial()
  .extend({ sexe: sexeEnumOpt, nombre: nombreOpt })
  .refine((d) => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

module.exports = {
  METHODES_IDENTIFICATION,
  createMoustique, updateMoustique, createTique, updateTique, createPuce, updatePuce,
  createPhlebotome, updatePhlebotome, ETAT_ABDOMINAL, MSG_ETAT_MALE,
  createCulicoide, updateCulicoide, STATUT_ABDOMINAL_CULICOIDE, MSG_STATUT_MALE,
  STATUT_SANGUIN, STATUT_SANGUIN_MOUSTIQUE, GORGEMENT_TIQUE, TRANCHE_HORAIRE,
};
