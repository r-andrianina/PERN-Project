// Dates d'une méthode de collecte (2026-12-10).
//
// Une méthode = une collecte datée : on ne saisit que la DATE DE COLLECTE
// (`dateReleve`, le matin où le piège est relevé, ou le jour d'une collecte
// ponctuelle). La date de pose en découle selon le type de méthode :
// · type nocturne (CDC, BG, HLC, pièges à rongeurs…) : posé la veille au soir ;
// · type ponctuel (collecte sur hôte, drag, larves…) : le jour même.
// Avant ce jour, les imports tiques/rongeurs écrivaient pose = relève, l'import
// principal toujours J-1, et le formulaire deux dates libres sans contrôle.
//
// Tout est en UTC à minuit pour ne pas glisser d'un jour selon le fuseau.

/** 'AAAA-MM-JJ' (ou Date, ou 'AAAA-MM-JJTHH:mm') → Date à minuit UTC, ou null. */
function jourUTC(valeur) {
  if (valeur === null || valeur === undefined || valeur === '') return null;
  const brut = valeur instanceof Date ? valeur.toISOString() : String(valeur);
  const d = new Date(`${brut.slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Date de pose déduite de la date de collecte et du type de méthode. */
function datePoseDe(dateReleve, nocturne) {
  const r = jourUTC(dateReleve);
  if (!r) return null;
  if (nocturne) r.setUTCDate(r.getUTCDate() - 1);
  return r;
}

/** { dateReleve, datePose } prêts à écrire, à partir de la date de collecte. */
function datesMethode(dateCollecte, nocturne) {
  const dateReleve = jourUTC(dateCollecte);
  return { dateReleve, datePose: datePoseDe(dateReleve, nocturne) };
}

module.exports = { jourUTC, datePoseDe, datesMethode };

