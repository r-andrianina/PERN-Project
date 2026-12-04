-- Culicoides : table propre (2026-12-04), sur le modèle de « phlebotomes »,
-- avec le statut abdominal de Dyce (femelles) et le montage sur lame.
-- Aucune fiche « autre spécimen » en production (sauvegarde du 2026-12-03) :
-- rien à reprendre.

-- CreateEnum
CREATE TYPE "StatutAbdominalCulicoide" AS ENUM ('nullipare', 'pare', 'gorgee', 'gravide');

-- CreateTable
CREATE TABLE "culicoides" (
    "id" SERIAL NOT NULL,
    "id_terrain" VARCHAR(50),
    "methode_id" INTEGER NOT NULL,
    "localite_id" INTEGER NOT NULL,
    "taxonomie_id" INTEGER NOT NULL,
    "nombre" INTEGER NOT NULL DEFAULT 1,
    "sexe" "Sexe" NOT NULL DEFAULT 'inconnu',
    "stade" VARCHAR(50),
    "statut_abdominal" "StatutAbdominalCulicoide",
    "montage" BOOLEAN,
    "solution_id" INTEGER,
    "container_id" INTEGER,
    "position" VARCHAR(10),
    "date_collecte" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "culicoides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "culicoides_methode_id_idx" ON "culicoides"("methode_id");

-- CreateIndex
CREATE INDEX "culicoides_localite_id_idx" ON "culicoides"("localite_id");

-- CreateIndex
CREATE INDEX "culicoides_container_id_idx" ON "culicoides"("container_id");

-- CreateIndex
CREATE INDEX "culicoides_taxonomie_id_idx" ON "culicoides"("taxonomie_id");

-- CreateIndex
CREATE INDEX "culicoides_date_collecte_idx" ON "culicoides"("date_collecte");

-- CreateIndex
CREATE UNIQUE INDEX "culicoides_localite_id_id_terrain_key" ON "culicoides"("localite_id", "id_terrain");

-- AddForeignKey
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_taxonomie_id_fkey" FOREIGN KEY ("taxonomie_id") REFERENCES "taxonomie_specimens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Dictionnaire : une branche « culicoide » ──
--   Diptera (culicoide) › Ceratopogonidae › Ceratopogoninae › Culicoides…
-- Seul le genre Culicoides est DÉPLACÉ depuis Ceratopogonidae (autre), avec
-- toute sa descendance, qui prend le type « culicoide ». Les 18 autres genres
-- de Ceratopogonidae (Forcipomyia, Dasyhelea…) restent « autre ». Les
-- identifiants ne changent pas : synonymes et fiches suivent leur nœud.
DO $$
DECLARE
  v_ancienne_famille INT;
  v_genre            INT;
  v_ordre            INT;
  v_famille          INT;
  v_sous_famille     INT;
  v_noeuds           INT;
BEGIN
  SELECT id INTO v_genre FROM taxonomie_specimens
   WHERE niveau = 'genre' AND lower(nom) = 'culicoides' AND type = 'autre'
   ORDER BY id LIMIT 1;
  IF v_genre IS NULL THEN
    RAISE NOTICE 'Genre Culicoides absent du dictionnaire (ou déjà déplacé) : rien à faire';
    RETURN;
  END IF;
  SELECT parent_id INTO v_ancienne_famille FROM taxonomie_specimens WHERE id = v_genre;

  SELECT id INTO v_ordre FROM taxonomie_specimens
   WHERE niveau = 'ordre' AND lower(nom) = 'diptera' AND type = 'culicoide' LIMIT 1;
  IF v_ordre IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, type, actif, created_at, updated_at)
    VALUES ('ordre', 'Diptera', 'culicoide', true, NOW(), NOW()) RETURNING id INTO v_ordre;
  END IF;

  SELECT id INTO v_famille FROM taxonomie_specimens
   WHERE niveau = 'famille' AND lower(nom) = 'ceratopogonidae' AND type = 'culicoide' LIMIT 1;
  IF v_famille IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, parent_id, type, auteur, annee, actif, created_at, updated_at)
    SELECT 'famille', 'Ceratopogonidae', v_ordre, 'culicoide', f.auteur, f.annee, true, NOW(), NOW()
      FROM (SELECT 1) x LEFT JOIN taxonomie_specimens f ON f.id = v_ancienne_famille
    RETURNING id INTO v_famille;
  END IF;

  SELECT id INTO v_sous_famille FROM taxonomie_specimens
   WHERE niveau = 'sous_famille' AND lower(nom) = 'ceratopogoninae' AND type = 'culicoide' LIMIT 1;
  IF v_sous_famille IS NULL THEN
    INSERT INTO taxonomie_specimens (niveau, nom, parent_id, type, auteur, annee, actif, created_at, updated_at)
    VALUES ('sous_famille', 'Ceratopogoninae', v_famille, 'culicoide', 'Newman', 1834, true, NOW(), NOW())
    RETURNING id INTO v_sous_famille;
  END IF;

  UPDATE taxonomie_specimens SET parent_id = v_sous_famille, type = 'culicoide', updated_at = NOW()
   WHERE id = v_genre;

  WITH RECURSIVE branche AS (
    SELECT id FROM taxonomie_specimens WHERE parent_id = v_genre
    UNION ALL
    SELECT t.id FROM taxonomie_specimens t JOIN branche b ON t.parent_id = b.id
  )
  UPDATE taxonomie_specimens SET type = 'culicoide', updated_at = NOW()
   WHERE id IN (SELECT id FROM branche) AND type IS DISTINCT FROM 'culicoide';
  GET DIAGNOSTICS v_noeuds = ROW_COUNT;

  RAISE NOTICE 'Culicoides : genre déplacé, % nœuds descendants passés au type culicoide', v_noeuds;
END $$;

-- ── Droits d'accès par type de spécimen ── (même règle que les phlébotomes)
ALTER TABLE "users" ALTER COLUMN "specimens_autorises"
  SET DEFAULT ARRAY['moustique', 'tique', 'puce', 'phlebotome', 'culicoide']::"TypeSpecimenTaxon"[];
UPDATE "users"
   SET "specimens_autorises" = array_append("specimens_autorises", 'culicoide'::"TypeSpecimenTaxon")
 WHERE NOT ('culicoide' = ANY("specimens_autorises"))
   AND ('autre' = ANY("specimens_autorises")
        OR "specimens_autorises" @> ARRAY['moustique', 'tique', 'puce']::"TypeSpecimenTaxon"[]);

-- Le type générique « Culicoïde » des autres spécimens ne sert plus.
UPDATE "types_autre_specimen" SET "actif" = false, "updated_at" = NOW()
 WHERE "code" IN ('CULICOIDES', 'CULICOIDE', 'CULIC');
