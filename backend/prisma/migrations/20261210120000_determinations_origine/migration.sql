-- Première identification des spécimens importés ou antérieurs (2026-12-10).
-- L'historique des déterminations (20261209140000) n'était alimenté que par la
-- saisie à l'écran : les spécimens importés — la grande majorité — et tous
-- ceux d'avant n'avaient aucune ligne.

CREATE TYPE "OrigineDetermination" AS ENUM ('saisie', 'import', 'reprise');
ALTER TABLE "determinations_specimens"
  ADD COLUMN "origine" "OrigineDetermination" NOT NULL DEFAULT 'saisie';

-- Reprise : l'identification actuelle de chaque spécimen qui a un taxon et
-- aucun historique. Auteur, méthode et date d'identification inconnus ; le
-- libellé est recalculé à l'affichage depuis le taxon (taxon_libelle NULL).
INSERT INTO "determinations_specimens" (specimen_type, specimen_id, taxonomie_id, methode, origine, created_at)
SELECT v.type::"TypeSpecimenTaxon", v.id, v.taxonomie_id, 'non_precisee', 'reprise', v.created_at
FROM (
            SELECT 'moustique'  AS type, id, taxonomie_id, created_at FROM moustiques
  UNION ALL SELECT 'tique',      id, taxonomie_id, created_at FROM tiques
  UNION ALL SELECT 'puce',       id, taxonomie_id, created_at FROM puces
  UNION ALL SELECT 'phlebotome', id, taxonomie_id, created_at FROM phlebotomes
  UNION ALL SELECT 'culicoide',  id, taxonomie_id, created_at FROM culicoides
  UNION ALL SELECT 'autre',      id, taxonomie_id, created_at FROM autres_specimens
) v
WHERE v.taxonomie_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "determinations_specimens" d
    WHERE d.specimen_type = v.type::"TypeSpecimenTaxon" AND d.specimen_id = v.id
  );
