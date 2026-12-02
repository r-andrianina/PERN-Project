// Aides de la cascade mission → localité → méthode (MethodeCascade).

const mois = (d, locale) => new Date(d).toLocaleDateString(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * « AFRICAM-MENABE-2024-09 · sept. 2024 », ou « 2026_0035 · PALU · mars 2026 ».
 * Le code projet n'est ajouté que s'il ne figure pas déjà dans l'ordre de
 * mission ; la période (mois de début, et de fin si différent) aide à
 * distinguer deux missions au même nom de projet.
 */
export function libelleMission(m, locale = 'fr-FR') {
  const parts = [m.ordreMission];
  const code = m.projet?.code;
  if (code && !m.ordreMission?.toUpperCase().includes(code.toUpperCase())) parts.push(code);
  if (m.dateDebut) {
    const debut = mois(m.dateDebut, locale);
    const fin = m.dateFin ? mois(m.dateFin, locale) : debut;
    parts.push(fin !== debut ? `${debut} – ${fin}` : debut);
  }
  return parts.join(' · ');
}

// Dernière mission / localité utilisées, par type de spécimen, sur ce poste.
// Simple confort : tout échec de stockage (navigation privée…) est ignoré.
const cle = (type) => `sm.saisie.${type}`;

export function lireDerniereSaisie(type) {
  if (!type) return null;
  try {
    const v = JSON.parse(localStorage.getItem(cle(type)) || 'null');
    return v && typeof v === 'object' ? { missionId: String(v.missionId || ''), localiteId: String(v.localiteId || '') } : null;
  } catch {
    return null;
  }
}

export function retenirDerniereSaisie(type, { missionId, localiteId }) {
  if (!type) return;
  try {
    localStorage.setItem(cle(type), JSON.stringify({ missionId: missionId || '', localiteId: localiteId || '' }));
  } catch { /* stockage indisponible */ }
}
