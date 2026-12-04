#!/usr/bin/env node
// Complexes d'espèces : création dans le dictionnaire et reprise des fiches.
//
// Contexte (2026-12-04). L'import retirait « s.l. » sans trace : une fiche
// « An. gambiae s.l. » était enregistrée comme l'espèce gambiae AU SENS
// STRICT, alors que la morphologie ne distingue pas gambiae, arabiensis et
// merus. Le dictionnaire a désormais un niveau `complexe` (migration
// 20261204090000_niveau_complexe) ; ce script :
//
//   1. crée chaque complexe de COMPLEXES ci-dessous, à côté de son espèce
//      nominale (sous le même sous-genre ou genre) ;
//   2. range dans le complexe les espèces membres trouvées à cet endroit ;
//   3. rattache au complexe les moustiques enregistrés sur l'espèce NOMINALE
//      (« gambiae ») — c'est-à-dire qu'il les affiche « gambiae s.l. », ce
//      qu'ils sont réellement. Les fiches qui ont une manipulation de labo
//      sont laissées sur l'espèce et listées : une identification moléculaire
//      a pu confirmer le sens strict, c'est à vérifier à la main.
//   4. désactive (sans supprimer) les doublons de l'espèce nominale une
//      fois vidés — actifs, ils réapparaissaient sans mention dans les menus.
//      Les fiches portant une AUTRE espèce du complexe (« arabiensis ») ne
//      bougent pas : elles ont été écrites ainsi.
//
// ── Emploi ────────────────────────────────────────────────────────────────
//   node scripts/complexes-especes.js            simulation : tout est joué
//                                                dans une transaction, le
//                                                rapport est affiché, puis
//                                                la transaction est annulée
//   node scripts/complexes-especes.js --apply    applique
//
// Idempotent : un complexe existant est réutilisé, une espèce déjà rangée
// n'est pas déplacée deux fois, une fiche déjà sur le complexe n'est plus
// comptée. Le relancer après un --apply n'affiche que des zéros.
//
// La liste des membres est À VALIDER PAR LES TAXONOMISTES. Ajouter un complexe
// plus tard ne demande pas ce script : l'écran Dictionnaire sait créer un
// complexe et y ranger des espèces (champ « Complexe » d'une espèce).

const prisma = require('../src/config/prisma');

const APPLIQUER = process.argv.includes('--apply');

const COMPLEXES = [
  { type: 'moustique', genre: 'Anopheles', nominale: 'gambiae',
    membres: ['gambiae', 'arabiensis', 'merus'] },
  { type: 'moustique', genre: 'Anopheles', nominale: 'funestus',
    membres: ['funestus', 'rivulorum', 'leesoni', 'parensis'] },
];

class Simulation extends Error {}

const insensible = (nom) => ({ equals: nom, mode: 'insensitive' });

/** Espèces nommées `nom` de ce genre, quel que soit le chemin (direct,
 *  sous-genre, complexe). */
async function especesDuGenre(tx, genreId, nom) {
  const sous = [{ parentId: genreId }, { parent: { niveau: 'sous_genre', parentId: genreId } }];
  return tx.taxonomieSpecimen.findMany({
    where: {
      niveau: 'espece', nom: insensible(nom),
      OR: [...sous, { parent: { niveau: 'complexe', OR: sous } }],
    },
    include: { parent: { select: { id: true, niveau: true, nom: true, parentId: true } } },
    orderBy: { id: 'asc' },
  });
}

async function traiterComplexe(tx, cfg, rapport) {
  const r = { complexe: `${cfg.genre} ${cfg.nominale} s.l.`, avertissements: [] };
  rapport.push(r);

  const genre = await tx.taxonomieSpecimen.findFirst({
    where: { niveau: 'genre', type: cfg.type, nom: insensible(cfg.genre) },
  });
  if (!genre) { r.avertissements.push(`genre ${cfg.genre} absent du dictionnaire — rien fait`); return; }

  // Espèce nominale « de référence » : celle rangée sous un sous-genre ou un
  // complexe d'abord (c'est là que vit l'arbre importé), sinon directement
  // sous le genre. Les autres exemplaires du même nom sont des doublons
  // (chantier de dédoublonnage en attente) : signalés, jamais déplacés.
  const nominales = await especesDuGenre(tx, genre.id, cfg.nominale);
  if (!nominales.length) { r.avertissements.push(`espèce ${cfg.nominale} absente sous ${cfg.genre} — rien fait`); return; }
  const reference = nominales.find((e) => e.parent.niveau !== 'genre') ?? nominales[0];
  const socleId = reference.parent.niveau === 'complexe' ? reference.parent.parentId : reference.parentId;
  const doublons = nominales.filter((e) => e.id !== reference.id);
  if (doublons.length) {
    r.avertissements.push(`${doublons.length} autre(s) entrée(s) « ${cfg.nominale} » sous ${cfg.genre} (doublons, ids ${doublons.map((d) => d.id).join(', ')}) — non déplacées ; leurs fiches sont reprises, puis elles sont désactivées si vides`);
  }

  // 1. Le complexe
  let complexe = await tx.taxonomieSpecimen.findFirst({
    where: { niveau: 'complexe', nom: insensible(cfg.nominale), parentId: socleId },
  });
  r.complexeCree = !complexe;
  if (!complexe) {
    complexe = await tx.taxonomieSpecimen.create({
      data: {
        niveau: 'complexe', nom: cfg.nominale.toLowerCase(), parentId: socleId, type: genre.type,
        description: `Complexe ${cfg.genre} ${cfg.nominale} s.l. — créé par scripts/complexes-especes.js`,
      },
    });
  }
  r.complexeId = complexe.id;

  // 2. Les espèces membres, prises au même endroit que l'espèce nominale
  r.especesRangees = [];
  r.membresAbsents = [];
  for (const membre of cfg.membres) {
    const candidates = await tx.taxonomieSpecimen.findMany({
      where: { niveau: 'espece', nom: insensible(membre), parentId: { in: [socleId, complexe.id] } },
    });
    if (!candidates.length) { r.membresAbsents.push(membre); continue; }
    for (const e of candidates) {
      if (e.parentId === complexe.id) continue;
      await tx.taxonomieSpecimen.update({ where: { id: e.id }, data: { parentId: complexe.id } });
      r.especesRangees.push(e.nom);
    }
  }

  // 3. Les fiches enregistrées sur l'espèce nominale (référence + doublons)
  const idsNominales = nominales.map((e) => e.id);
  const fiches = await tx.moustique.findMany({
    where: { taxonomieId: { in: idsNominales } },
    select: { id: true, nombre: true, idTerrain: true },
  });
  const avecLabo = new Set((await tx.manipulationLabo.findMany({
    where: { specimenType: 'moustique', specimenId: { in: fiches.map((f) => f.id) } },
    select: { specimenId: true },
  })).map((m) => m.specimenId));
  const aReprendre = fiches.filter((f) => !avecLabo.has(f.id));
  if (aReprendre.length) {
    await tx.moustique.updateMany({
      where: { id: { in: aReprendre.map((f) => f.id) } },
      data:  { taxonomieId: complexe.id },
    });
  }
  // 4. Les doublons de l'espèce nominale, une fois vidés, sont DÉSACTIVÉS
  // (pas supprimés — réversible depuis l'écran Dictionnaire). Actifs, ils
  // réintroduisaient exactement la confusion corrigée ici : le sélecteur
  // proposait « Anopheles gambiae » sans mention à côté du s.l. et du s.s.,
  // et une ligne d'import « gambiae s.s. » pouvait tomber sur eux plutôt que
  // sur l'espèce rangée dans le complexe (constaté à l'écran le 2026-12-04).
  r.doublonsDesactives = [];
  for (const d of doublons) {
    const restants = await tx.taxonomieSpecimen.findUnique({
      where:  { id: d.id },
      select: { actif: true, _count: { select: { enfants: true, moustiques: true, tiques: true, puces: true, autresSpecimens: true } } },
    });
    const c = restants._count;
    if (!restants.actif || c.enfants + c.moustiques + c.tiques + c.puces + c.autresSpecimens > 0) continue;
    await tx.taxonomieSpecimen.update({ where: { id: d.id }, data: { actif: false } });
    r.doublonsDesactives.push(d.id);
  }

  r.fichesReprises   = aReprendre.length;
  r.individusRepris  = aReprendre.reduce((s, f) => s + (f.nombre ?? 0), 0);
  r.fichesAvecLabo   = fiches.filter((f) => avecLabo.has(f.id)).map((f) => `${f.id} (${f.idTerrain ?? '—'})`);
}

async function main() {
  const rapport = [];
  try {
    await prisma.$transaction(async (tx) => {
      for (const cfg of COMPLEXES) await traiterComplexe(tx, cfg, rapport);
      if (!APPLIQUER) throw new Simulation();
    }, { timeout: 120_000 });
  } catch (e) {
    if (!(e instanceof Simulation)) throw e;
  }

  console.log(APPLIQUER ? '=== APPLIQUÉ ===' : '=== SIMULATION — rien n\'a été écrit (relancer avec --apply) ===');
  for (const r of rapport) {
    console.log(`\n${r.complexe}`);
    if (r.complexeId) {
      console.log(`  complexe            : ${r.complexeCree ? 'créé' : 'existait déjà'} (id ${r.complexeId})`);
      console.log(`  espèces rangées     : ${r.especesRangees.length ? r.especesRangees.join(', ') : 'aucune (déjà fait)'}`);
      if (r.membresAbsents.length) console.log(`  membres non trouvés : ${r.membresAbsents.join(', ')} (absents du dictionnaire à cet endroit)`);
      console.log(`  fiches reprises     : ${r.fichesReprises} (${r.individusRepris} individus) → « s.l. »`);
      if (r.doublonsDesactives.length) console.log(`  doublons désactivés : ids ${r.doublonsDesactives.join(', ')} (vides ; réactivables depuis le Dictionnaire)`);
      if (r.fichesAvecLabo.length) {
        console.log(`  laissées sur l'espèce (manipulation de labo, à vérifier) : ${r.fichesAvecLabo.length}`);
        console.log(`    ${r.fichesAvecLabo.slice(0, 20).join(', ')}${r.fichesAvecLabo.length > 20 ? ' …' : ''}`);
      }
    }
    for (const a of r.avertissements) console.log(`  ⚠ ${a}`);
  }
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
