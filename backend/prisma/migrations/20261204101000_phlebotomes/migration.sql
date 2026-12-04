-- Phlébotomes : table propre (2026-12-04), sur le modèle de « puces », sans
-- hôte, avec deux caractères propres (état abdominal, montage sur lame).
-- Jusqu'ici ils n'avaient que l'écran générique « autres spécimens » — aucune
-- fiche n'y avait été saisie en production (vérifié sur la sauvegarde du
-- 2026-12-03), il n'y a donc rien à reprendre.

-- CreateEnum
CREATE TYPE "EtatAbdominal" AS ENUM ('a_jeun', 'gorge', 'semi_gravide', 'gravide');


-- CreateTable
CREATE TABLE "phlebotomes" (
    "id" SERIAL NOT NULL,
    "id_terrain" VARCHAR(50),
    "methode_id" INTEGER NOT NULL,
    "localite_id" INTEGER NOT NULL,
    "taxonomie_id" INTEGER NOT NULL,
    "nombre" INTEGER NOT NULL DEFAULT 1,
    "sexe" "Sexe" NOT NULL DEFAULT 'inconnu',
    "stade" VARCHAR(50),
    "etat_abdominal" "EtatAbdominal",
    "montage" BOOLEAN,
    "solution_id" INTEGER,
    "container_id" INTEGER,
    "position" VARCHAR(10),
    "date_collecte" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "phlebotomes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "phlebotomes_methode_id_idx" ON "phlebotomes"("methode_id");

-- CreateIndex
CREATE INDEX "phlebotomes_localite_id_idx" ON "phlebotomes"("localite_id");

-- CreateIndex
CREATE INDEX "phlebotomes_container_id_idx" ON "phlebotomes"("container_id");

-- CreateIndex
CREATE INDEX "phlebotomes_taxonomie_id_idx" ON "phlebotomes"("taxonomie_id");

-- CreateIndex
CREATE INDEX "phlebotomes_date_collecte_idx" ON "phlebotomes"("date_collecte");

-- CreateIndex
CREATE UNIQUE INDEX "phlebotomes_localite_id_id_terrain_key" ON "phlebotomes"("localite_id", "id_terrain");

-- AddForeignKey
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_taxonomie_id_fkey" FOREIGN KEY ("taxonomie_id") REFERENCES "taxonomie_specimens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ── Dictionnaire : une branche « phlebotome », comme celle des moustiques ──
--
-- Les moustiques ont leur propre ordre Diptera (type moustique) à côté du
-- Diptera de type « autre ». Les phlébotomes suivent le même modèle :
--   Diptera (phlebotome) › Psychodidae › Phlebotominae › genres…
-- Les genres de phlébotomes sont DÉPLACÉS depuis Psychodidae (autre), et toute
-- leur descendance prend le type « phlebotome ». Les genres de Psychodinae
-- (« mouches papillons ») restent dans la branche « autre ». Les identifiants
-- ne changent pas : synonymes et éventuelles fiches suivent leur nœud.
DO $$
DECLARE
  v_ancienne_famille INT;
  v_ordre            INT;
  v_famille          INT;
  v_sous_famille     INT;
  v_genres           INT;
  v_noeuds           INT;
BEGIN
  SELECT id INTO v_ancienne_famille FROM taxonomie_specimens
   WHERE niveau = 'famille' AND lower(nom) = 'psychodidae' AND type = 'autre'
   ORDER BY id LIMIT 1;
  IF v_ancienne_famille IS NULL THEN
    RAISE NOTICE 'Psychodidae absent du dictionnaire : aucune branche déplacée';
    RETURN;
  END IF;

  SELECT id INTO v_ordre FROM taxonomie_specimens
   WHERE niveau = 'ordre' AND lower(nom) = 'diptera' AND type = 'phlebotome' LIMIT 1;
  IF v_ordre IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, type, actif, created_at, updated_at)
    VALUES ('ordre', 'Diptera', 'phlebotome', true, NOW(), NOW()) RETURNING id INTO v_ordre;
  END IF;

  SELECT id INTO v_famille FROM taxonomie_specimens
   WHERE niveau = 'famille' AND lower(nom) = 'psychodidae' AND type = 'phlebotome' LIMIT 1;
  IF v_famille IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, parent_id, type, auteur, annee, actif, created_at, updated_at)
    SELECT 'famille', nom, v_ordre, 'phlebotome', auteur, annee, true, NOW(), NOW()
      FROM taxonomie_specimens WHERE id = v_ancienne_famille
    RETURNING id INTO v_famille;
  END IF;

  SELECT id INTO v_sous_famille FROM taxonomie_specimens
   WHERE niveau = 'sous_famille' AND lower(nom) = 'phlebotominae' AND type = 'phlebotome' LIMIT 1;
  IF v_sous_famille IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, parent_id, type, auteur, annee, nom_commun, actif, created_at, updated_at)
    VALUES ('sous_famille', 'Phlebotominae', v_famille, 'phlebotome', 'Rondani', 1840, 'Phlébotomes', true, NOW(), NOW())
    RETURNING id INTO v_sous_famille;
  END IF;

  UPDATE taxonomie_specimens SET parent_id = v_sous_famille, updated_at = NOW()
   WHERE parent_id = v_ancienne_famille AND niveau = 'genre'
     AND lower(nom) NOT IN ('psychoda', 'brunettia', 'telmatoscopus', 'ulomyia', 'oligodontomyia');
  GET DIAGNOSTICS v_genres = ROW_COUNT;

  WITH RECURSIVE branche AS (
    SELECT id FROM taxonomie_specimens WHERE parent_id = v_sous_famille
    UNION ALL
    SELECT t.id FROM taxonomie_specimens t JOIN branche b ON t.parent_id = b.id
  )
  UPDATE taxonomie_specimens SET type = 'phlebotome', updated_at = NOW()
   WHERE id IN (SELECT id FROM branche) AND type IS DISTINCT FROM 'phlebotome';
  GET DIAGNOSTICS v_noeuds = ROW_COUNT;

  RAISE NOTICE 'Phlébotomes : % genres déplacés, % nœuds passés au type phlebotome', v_genres, v_noeuds;
END $$;

-- ── Droits d'accès par type de spécimen ──
-- Les nouveaux comptes reçoivent les phlébotomes comme les trois autres types.
ALTER TABLE "users" ALTER COLUMN "specimens_autorises"
  SET DEFAULT ARRAY['moustique', 'tique', 'puce', 'phlebotome']::"TypeSpecimenTaxon"[];
-- Comptes existants : ceux qui avaient l'accès par défaut (les trois types)
-- ou l'accès aux « autres spécimens », par où passaient les phlébotomes.
UPDATE "users"
   SET "specimens_autorises" = array_append("specimens_autorises", 'phlebotome'::"TypeSpecimenTaxon")
 WHERE NOT ('phlebotome' = ANY("specimens_autorises"))
   AND ('autre' = ANY("specimens_autorises")
        OR "specimens_autorises" @> ARRAY['moustique', 'tique', 'puce']::"TypeSpecimenTaxon"[]);

-- Les types génériques « phlébotome » des autres spécimens ne servent plus :
-- désactivés (réversible depuis le dictionnaire), pas supprimés.
UPDATE "types_autre_specimen" SET "actif" = false, "updated_at" = NOW()
 WHERE "code" IN ('PHLEBOTOME', 'PHLEB');
