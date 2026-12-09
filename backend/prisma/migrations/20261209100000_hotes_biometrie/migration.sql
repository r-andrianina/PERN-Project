-- Import des rongeurs et de leurs puces (2026-12-09) — fichiers d'investigation
-- peste (ex. INVESTIGATION_PESTE_AMBALAVAO_2026.xlsx).
--
-- 1. Fiche Hôte : biométrie et dissection des micromammifères.
-- 2. Référentiels : pièges BTS et Sherman, solutions BHI et Bocal, Mus musculus.
--    Ajouts seulement, et seulement s'ils manquent : la migration se rejoue sans
--    effet sur une base qui les a déjà (saisis à la main par exemple).

ALTER TABLE "hotes"
  ADD COLUMN "poids_g"           DOUBLE PRECISION,
  ADD COLUMN "tete_corps_mm"     DOUBLE PRECISION,
  ADD COLUMN "queue_mm"          DOUBLE PRECISION,
  ADD COLUMN "oreille_mm"        DOUBLE PRECISION,
  ADD COLUMN "patte_posterieure" VARCHAR(20),
  ADD COLUMN "dissection"        VARCHAR(100);

INSERT INTO types_methode_collecte (code, nom, description, actif, created_at, updated_at) VALUES
  ('BTS',     'Piège BTS',     'Piège à rongeurs grillagé (BTS, type ratière), posé pour la nuit.', true, NOW(), NOW()),
  ('SHERMAN', 'Piège Sherman', 'Piège à rongeurs Sherman (boîte en aluminium), posé pour la nuit.', true, NOW(), NOW())
ON CONFLICT (code) DO NOTHING;

INSERT INTO solutions_conservation (nom, description, actif, created_at, updated_at) VALUES
  ('BHI',   'Bouillon cœur-cervelle (Brain Heart Infusion) : milieu de culture pour la recherche de Yersinia pestis.', true, NOW(), NOW()),
  ('Bocal', 'Conservées ensemble dans un bocal, avant tri et identification au laboratoire.', true, NOW(), NOW())
ON CONFLICT (nom) DO NOTHING;

-- Mus musculus, sous Muridae (créé sous Rodentia si besoin).
DO $$
DECLARE
  v_ordre   INT;
  v_famille INT;
  v_genre   INT;
BEGIN
  SELECT id INTO v_famille FROM taxonomie_hotes WHERE niveau = 'famille' AND lower(nom) = 'muridae' LIMIT 1;
  IF v_famille IS NULL THEN
    SELECT id INTO v_ordre FROM taxonomie_hotes WHERE niveau = 'ordre' AND lower(nom) = 'rodentia' LIMIT 1;
    IF v_ordre IS NULL THEN
      INSERT INTO taxonomie_hotes (niveau, nom, actif, created_at, updated_at)
      VALUES ('ordre', 'Rodentia', true, NOW(), NOW()) RETURNING id INTO v_ordre;
    END IF;
    INSERT INTO taxonomie_hotes (niveau, nom, parent_id, actif, created_at, updated_at)
    VALUES ('famille', 'Muridae', v_ordre, true, NOW(), NOW()) RETURNING id INTO v_famille;
  END IF;

  SELECT id INTO v_genre FROM taxonomie_hotes WHERE niveau = 'genre' AND lower(nom) = 'mus' LIMIT 1;
  IF v_genre IS NULL THEN
    INSERT INTO taxonomie_hotes (niveau, nom, parent_id, actif, created_at, updated_at)
    VALUES ('genre', 'Mus', v_famille, true, NOW(), NOW()) RETURNING id INTO v_genre;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM taxonomie_hotes WHERE niveau = 'espece' AND lower(nom) = 'musculus' AND parent_id = v_genre) THEN
    INSERT INTO taxonomie_hotes (niveau, nom, parent_id, nom_commun, actif, created_at, updated_at)
    VALUES ('espece', 'musculus', v_genre, 'Souris domestique', true, NOW(), NOW());
  END IF;
END $$;
