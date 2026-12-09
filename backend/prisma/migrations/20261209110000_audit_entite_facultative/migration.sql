-- Audit des suppressions groupées (2026-12-09).
--
-- Une suppression groupée ne porte pas sur UNE ligne : le code l'écrivait avec
-- entity_id = NULL, que la colonne refusait. L'erreur était avalée par
-- logAudit (l'audit ne bloque jamais une requête) : AUCUNE suppression groupée
-- n'a jamais été journalisée. La colonne devient facultative ; la liste des
-- lignes supprimées est portée par old_values.
ALTER TABLE "audit_logs" ALTER COLUMN "entity_id" DROP NOT NULL;
