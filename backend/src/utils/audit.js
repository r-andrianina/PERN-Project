// backend/src/utils/audit.js
// Helper d'historisation générique pour les référentiels (CDC §3 — historisation)
// Écrit une entrée dans audit_logs à chaque CRUD/activation/désactivation.

const prisma      = require('../config/prisma');
const sseManager  = require('./sseManager');

const ACTIONS = {
  CREATE:       'CREATE',
  UPDATE:       'UPDATE',
  DELETE:       'DELETE',
  ACTIVATE:     'ACTIVATE',
  DEACTIVATE:   'DEACTIVATE',
  READ:         'READ',
  // Authentification (2026-09-14). Portées par l'entité 'Auth', exclue du
  // centre de notifications : ce sont des données de sécurité pour les admins.
  LOGIN:        'LOGIN',
  LOGIN_FAILED: 'LOGIN_FAILED',
  // Mot de passe par lien à usage unique (2026-12-02), entité 'Auth' aussi.
  PASSWORD_RESET_REQUESTED: 'PASSWORD_RESET_REQUESTED', // « mot de passe oublié »
  PASSWORD_LINK_CREATED:    'PASSWORD_LINK_CREATED',    // lien généré par un admin
  PASSWORD_SET_BY_LINK:     'PASSWORD_SET_BY_LINK',     // lien utilisé
};

/**
 * Construit la ligne `audit_logs` correspondant à une action, SANS l'écrire.
 *
 * Extrait de logAudit pour que les écritures en masse puissent l'insérer via
 * leur propre client — typiquement le client transactionnel d'un import, qui
 * doit valider ou annuler l'audit en même temps que les données qu'il décrit
 * (cf. import.controller.js : c'est cette entrée qui porte l'empreinte du
 * fichier et bloque un ré-import ; l'écrire hors transaction laissait un import
 * validé sans sa garde).
 */
/**
 * @param {number} [params.userId] auteur, quand `req.user` n'existe pas encore.
 *   Cas unique à ce jour : la connexion elle-même — au moment où `login()`
 *   journalise, aucun token n'a été vérifié, donc `req.user` est absent et
 *   l'entrée serait anonyme. Sans cet override, la question « qui s'est
 *   connecté ? » resterait sans réponse, ce qui viderait la traçabilité de son
 *   objet. Partout ailleurs, laisser `req` décider.
 */
function buildAuditData({ req, action, entity, entityId, oldValues, newValues, userId }) {
  return {
    userId:    userId ?? req?.user?.id ?? null,
    action,
    entity,
    entityId,
    oldValues: oldValues ?? null,
    newValues: newValues ?? null,
    metadata: {
      ip:        req?.ip ?? null,
      userAgent: req?.headers?.['user-agent'] ?? null,
      method:    req?.method ?? null,
      path:      req?.originalUrl ?? null,
    },
  };
}

/** Notifie en temps réel tous les utilisateurs connectés sauf l'auteur. */
function notifierActivite(actorId) {
  try {
    sseManager.broadcast(actorId, 'new_activity', { actorId });
  } catch (err) {
    console.error('Erreur diffusion SSE :', err.message);
  }
}

/**
 * Enregistre une entrée d'audit.
 * @param {object} params
 * @param {object} params.req       - requête Express (pour user + ip)
 * @param {string} params.action    - une valeur de ACTIONS
 * @param {string} params.entity    - nom de l'entité (ex: "TaxonomieSpecimen")
 * @param {number} params.entityId  - id de la ligne concernée
 * @param {object} [params.oldValues]
 * @param {object} [params.newValues]
 */
async function logAudit(params) {
  try {
    await prisma.auditLog.create({ data: buildAuditData(params) });
    // `notify: false` pour les entrées que le centre de notifications filtre de
    // toute façon (authentification) : diffuser "new_activity" ferait recharger
    // le flux de tous les clients connectés pour n'y rien trouver de nouveau.
    if (params.notify !== false) {
      notifierActivite(params.userId ?? params.req?.user?.id ?? null);
    }
  } catch (err) {
    // L'audit ne doit jamais bloquer la requête utilisateur ;
    // on log côté serveur sans relancer.
    console.error('Erreur audit :', err.message);
    // … sauf en test : c'est ce silence qui a caché, de bout en bout, la perte
    // de toutes les suppressions groupées (entity_id NULL refusé, 2026-12-09).
    if (process.env.NODE_ENV === 'test') throw err;
  }
}

/** Au-delà, la liste des lignes supprimées est tronquée (le compte reste exact). */
const MAX_LIGNES_AUDITEES = 5000;

/**
 * Contenu d'audit d'une suppression groupée : combien, selon quels critères,
 * et QUELLES lignes (id + identifiant terrain) — sans quoi l'entrée dit qu'on a
 * supprimé, mais pas quoi.
 */
function detailSuppressionGroupee({ deleted, skipped, criteria, supprimes = [] }) {
  return {
    bulkDelete: true, deleted, skipped,
    criteria: JSON.stringify(criteria),
    supprimes: supprimes.slice(0, MAX_LIGNES_AUDITEES).map((r) => ({ id: r.id, idTerrain: r.idTerrain ?? null })),
    ...(supprimes.length > MAX_LIGNES_AUDITEES ? { supprimesTronques: supprimes.length - MAX_LIGNES_AUDITEES } : {}),
  };
}

module.exports = { logAudit, buildAuditData, notifierActivite, detailSuppressionGroupee, ACTIONS };
