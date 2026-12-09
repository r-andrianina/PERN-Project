-- Audit 2026-12-09 : provenance de l'identification. Historique des
-- déterminations d'un spécimen (qui — fiche Personnel —, comment, quand, et
-- le compte qui l'a saisie). Aucune ligne n'est créée pour les spécimens
-- existants : leur provenance n'a jamais été enregistrée.
CREATE TYPE "MethodeIdentification" AS ENUM ('morphologique', 'moleculaire', 'non_precisee');

CREATE TABLE "determinations_specimens" (
    "id" SERIAL NOT NULL,
    "specimen_type" "TypeSpecimenTaxon" NOT NULL,
    "specimen_id" INTEGER NOT NULL,
    "taxonomie_id" INTEGER,
    "taxon_libelle" VARCHAR(300),
    "methode" "MethodeIdentification" NOT NULL DEFAULT 'non_precisee',
    "identifie_par_id" INTEGER,
    "date_identification" DATE,
    "saisi_par_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "determinations_specimens_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "determinations_specimens_specimen_type_specimen_id_created__idx"
    ON "determinations_specimens"("specimen_type", "specimen_id", "created_at");

ALTER TABLE "determinations_specimens" ADD CONSTRAINT "determinations_specimens_taxonomie_id_fkey"
    FOREIGN KEY ("taxonomie_id") REFERENCES "taxonomie_specimens"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "determinations_specimens" ADD CONSTRAINT "determinations_specimens_identifie_par_id_fkey"
    FOREIGN KEY ("identifie_par_id") REFERENCES "personnel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "determinations_specimens" ADD CONSTRAINT "determinations_specimens_saisi_par_id_fkey"
    FOREIGN KEY ("saisi_par_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
