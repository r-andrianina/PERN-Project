-- Dates d'une méthode de collecte (2026-12-10).
-- On ne saisit plus que la date de collecte (date_releve) ; la date de pose en
-- découle selon le type : veille pour un piège de nuit, jour même sinon.

-- 1. Le type dit s'il s'agit d'un piège de nuit.
ALTER TABLE "types_methode_collecte" ADD COLUMN "nocturne" BOOLEAN NOT NULL DEFAULT false;

UPDATE "types_methode_collecte" SET "nocturne" = true
WHERE "code" IN ('CDC', 'BG', 'HLC', 'DN', 'PMT', 'ZP-DP', 'PIEGE-CO2', 'BTS', 'SHERMAN', 'PIEGE-RG');

-- 2. Méthode sans date de collecte mais dont tous les spécimens datés
--    partagent la même date : c'est sa date de collecte.
WITH dates AS (
  SELECT methode_id, date_collecte FROM moustiques     WHERE date_collecte IS NOT NULL
  UNION ALL SELECT methode_id, date_collecte FROM tiques          WHERE date_collecte IS NOT NULL
  UNION ALL SELECT methode_id, date_collecte FROM puces           WHERE date_collecte IS NOT NULL
  UNION ALL SELECT methode_id, date_collecte FROM phlebotomes     WHERE date_collecte IS NOT NULL
  UNION ALL SELECT methode_id, date_collecte FROM culicoides      WHERE date_collecte IS NOT NULL
  UNION ALL SELECT methode_id, date_collecte FROM autres_specimens WHERE date_collecte IS NOT NULL
), unique_date AS (
  SELECT methode_id, MIN(date_collecte) AS d
  FROM dates GROUP BY methode_id HAVING COUNT(DISTINCT date_collecte) = 1
)
UPDATE "methodes_collecte" m SET "date_releve" = u.d::timestamp
FROM unique_date u
WHERE u.methode_id = m.id AND m."date_releve" IS NULL;

-- 3. Date de pose recalculée partout où la date de collecte est connue.
UPDATE "methodes_collecte" m
SET "date_pose" = CASE WHEN t."nocturne" THEN m."date_releve" - INTERVAL '1 day' ELSE m."date_releve" END
FROM "types_methode_collecte" t
WHERE t.id = m."type_methode_id"
  AND m."date_releve" IS NOT NULL
  AND m."date_pose" IS DISTINCT FROM
      (CASE WHEN t."nocturne" THEN m."date_releve" - INTERVAL '1 day' ELSE m."date_releve" END);
