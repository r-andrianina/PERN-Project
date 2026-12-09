// frontend/src/utils/notifications.js
// Transforme une entrée audit_logs (telle que renvoyée par /notifications)
// en phrase lisible pour le centre de notifications.

import { tCourant, interpolate } from '../lib/i18n';

// Phrases traduites (2026-12-03) : notifTexte.* dans lib/i18n.js, lues dans
// la langue courante. Les composants qui les affichent utilisent useT() et se
// re-rendent donc au changement de langue.
const tr = (cle, vars) => interpolate(tCourant(`notifTexte.${cle}`), vars);
// Libellé connu, ou repli sur la valeur brute (entité / action inconnue).
const connu = (cle, brut) => {
  const complet = `notifTexte.${cle}`;
  const v = tCourant(complet);
  return v === complet ? brut : v;
};

// Champs suivis dans le détail d'une modification (libellés : notifTexte.champs).
const CHAMPS_SUIVIS = [
  'nom', 'code', 'actif', 'description', 'nombre', 'sexe', 'stade', 'notes',
  'role', 'capacity', 'type', 'taxonomieId', 'solutionId', 'dateCollecte',
  'region', 'district', 'commune', 'fokontany', 'contacts', 'fonction', 'equipe',
  'typeMethodeId', 'typeHabitatId', 'typeEnvironnementId',
];

const GPS_ENTITIES = new Set(['Localite', 'MethodeCollecte']);

function describeGpsChange(old, neu) {
  if (old.altitudeM !== undefined && neu.altitudeM !== undefined && Number(old.altitudeM ?? 0) !== Number(neu.altitudeM ?? 0)) {
    return tr('altitude', { avant: old.altitudeM ?? '—', apres: neu.altitudeM ?? '—' });
  }
  const latChanged = old.latitude !== undefined && neu.latitude !== undefined && Number(old.latitude ?? 0) !== Number(neu.latitude ?? 0);
  const lngChanged = old.longitude !== undefined && neu.longitude !== undefined && Number(old.longitude ?? 0) !== Number(neu.longitude ?? 0);
  if (latChanged || lngChanged) return tr('coordonnees');
  return null;
}

function describeFieldChanges(old, neu) {
  const changed = CHAMPS_SUIVIS.filter((f) =>
    old[f] !== undefined && neu[f] !== undefined && String(old[f]) !== String(neu[f])
  );
  if (!changed.length) return null;
  const premier = tr('champModifie', { champ: connu(`champs.${changed[0]}`, changed[0]) });
  return changed.length > 1 ? premier + tr('autresChamps', { n: changed.length - 1 }) : premier;
}

/** Construit la phrase d'une notification, ex: "Rindra a modifié le point GPS [ID: 24] (...)" */
export function formatNotificationText(item) {
  const auteur = item.user ? `${item.user.prenom} ${item.user.nom}` : tr('unUtilisateur');
  const verbe  = connu(`verbes.${item.action}`, item.action);
  const entite = connu(`entites.${item.entity}`, item.entity);
  const old = item.oldValues || {};
  const neu = item.newValues || {};

  // Import Excel : une entrée = un lot importé dans une mission, pas un objet
  // unique. Le rendu générique ("a créé ImportMoustiques [ID: 43]") serait
  // trompeur — l'ID est celui de la mission, pas d'un spécimen.
  if (item.entity === 'ImportMoustiques') {
    const n = neu.importes ?? 0;
    return tr('importMoustiques', {
      auteur, n,
      specimens: tr(n > 1 ? 'moustiques' : 'moustique'),
      cible: neu.ordreMission ? tr('missionNommee', { om: neu.ordreMission }) : tr('missionId', { id: item.entityId }),
      fichier: neu.fichier ? tr('fichier', { nom: neu.fichier }) : '',
    });
  }

  // Import de l'annuaire du personnel : un lot de fiches, pas une fiche.
  if (item.entity === 'ImportPersonnel') {
    return tr('importPersonnel', {
      auteur,
      fichier: neu.import ? ` (${neu.import})` : '',
      creees: neu.creees ?? 0,
      maj: neu.misesAJour ?? 0,
    });
  }

  // Suppression groupée : un lot, pas une ligne (entityId vide).
  if (old.bulkDelete) {
    return tr('suppressionGroupee', { auteur, n: old.deleted ?? 0, type: item.entity });
  }

  if (GPS_ENTITIES.has(item.entity) && item.action === 'UPDATE') {
    const gpsDetail = describeGpsChange(old, neu);
    if (gpsDetail) {
      return tr('phrase', { auteur, verbe, cible: tr('cibleId', { entite: tr('pointGps'), id: item.entityId }), detail: ` (${gpsDetail})` });
    }
  }

  const nom = neu.nom ?? old.nom ?? neu.idTerrain ?? old.idTerrain ?? null;
  const cible = nom ? tr('cibleNommee', { entite, nom }) : tr('cibleId', { entite, id: item.entityId });

  let detail = '';
  if (item.action === 'UPDATE') {
    const fieldDetail = describeFieldChanges(old, neu);
    if (fieldDetail) detail = ` (${fieldDetail})`;
  }

  return tr('phrase', { auteur, verbe, cible, detail });
}

/** Résout l'URL de navigation pour une entrée audit_log.
 *  Retourne null si l'entité n'a pas de page dédiée. */
export function resolveEntityUrl(entity, entityId, action) {
  const isDelete = action === 'DELETE';
  const urls = {
    Moustique:            isDelete ? '/specimens/moustiques'  : `/specimens/moustiques/${entityId}`,
    Tique:                isDelete ? '/specimens/tiques'      : `/specimens/tiques/${entityId}`,
    Puce:                 isDelete ? '/specimens/puces'       : `/specimens/puces/${entityId}`,
    Phlebotome:           isDelete ? '/specimens/phlebotomes' : `/specimens/phlebotomes/${entityId}`,
    Culicoide:            isDelete ? '/specimens/culicoides'  : `/specimens/culicoides/${entityId}`,
    Mission:              isDelete ? '/missions'              : `/missions/${entityId}`,
    Projet:               isDelete ? '/projets'               : `/projets/${entityId}`,
    Hote:                 isDelete ? '/hotes'                   : `/hotes/${entityId}`,
    Container:            '/missions',
    ImportMoustiques:     `/missions/${entityId}`, // entityId = la mission importée
    MethodeCollecte:      '/missions',
    Localite:             '/missions',
    TaxonomieSpecimen:    '/dictionnaire/taxonomie-specimens',
    TaxonomieHote:        '/dictionnaire/taxonomie-hotes',
    TypeMethodeCollecte:  '/dictionnaire/types-methode',
    SolutionConservation: '/dictionnaire/solutions-conservation',
    TypeEnvironnement:    '/dictionnaire/types-environnement',
    TypeHabitat:          '/dictionnaire/types-habitat',
    Personnel:            '/dictionnaire/personnel',
    ImportPersonnel:      '/dictionnaire/personnel',
    User:                 '/utilisateurs',
  };
  return urls[entity] ?? null;
}

/** Formate une date : « Aujourd'hui à 14h32 » / "Today at 14:32", « Hier à … », ou date complète. */
export function formatRelativeDate(dateStr) {
  const date   = new Date(dateStr);
  const now    = new Date();
  const locale = tCourant('common.locale');
  const brute  = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  // Usage français : 14h32 ; ailleurs 14:32.
  const heure  = locale.startsWith('fr') ? brute.replace(':', 'h') : brute;

  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return tr('aujourdhui', { heure });

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return tr('hier', { heure });

  const jour = date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' });
  return tr('dateHeure', { date: jour, heure });
}
