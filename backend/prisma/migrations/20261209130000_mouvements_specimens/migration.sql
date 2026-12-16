-- Audit 2026-12-09 : journal des déplacements d'un spécimen entre boîtes,
-- plaques et positions. Jusque-là, un changement de container ou de position
-- n'était tracé nulle part (pickAuditFields l'exclut de l'audit).
-- Polymorphe (type + id, sans clé étrangère vers le spécimen) : l'historique
-- survit à la suppression du spécimen ou du container.
CREATE TABLE "mouvements_specimens" (
    "id" SERIAL NOT NULL,
    "specimen_type" "TypeSpecimenTaxon" NOT NULL,
    "specimen_id" INTEGER NOT NULL,
    "ancien_container_id" INTEGER,
    "ancien_container_code" VARCHAR(50),
    "ancienne_position" VARCHAR(10),
    "nouveau_container_id" INTEGER,
    "nouveau_container_code" VARCHAR(50),
    "nouvelle_position" VARCHAR(10),
    "user_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mouvements_specimens_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mouvements_specimens_specimen_type_specimen_id_created_at_idx"
    ON "mouvements_specimens"("specimen_type", "specimen_id", "created_at");

ALTER TABLE "mouvements_specimens" ADD CONSTRAINT "mouvements_specimens_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
