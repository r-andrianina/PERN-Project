-- Actions d'audit du mot de passe par lien à usage unique (2026-12-02).
--
-- `audit_logs.action` est une énumération PostgreSQL : une valeur absente y
-- est REFUSÉE à l'écriture, et `logAudit` avale ses erreurs (l'audit ne doit
-- jamais bloquer une requête). Sans ces valeurs, les demandes et les liens
-- seraient restés absents du journal, sans aucun message d'erreur visible.
-- Même forme que 20260914090000_audit_login_actions.

ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PASSWORD_RESET_REQUESTED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PASSWORD_LINK_CREATED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'PASSWORD_SET_BY_LINK';
