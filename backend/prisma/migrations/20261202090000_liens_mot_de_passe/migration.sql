-- Réinitialisation du mot de passe par lien à usage unique (2026-12-02).
--
-- Avant : l'admin tapait un nouveau mot de passe et le transmettait en clair
-- (oral, messagerie) ; il le connaissait, et l'utilisateur le gardait.
-- Désormais l'admin génère un lien ; l'utilisateur choisit lui-même son mot de
-- passe. Seule l'empreinte SHA-256 du code est stockée.
--
-- Purement additif : une colonne nullable sur `users`, une table nouvelle.
-- Aucune donnée existante n'est modifiée.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "reinit_demandee_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "liens_mot_de_passe" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "empreinte" CHAR(64) NOT NULL,
    "motif" VARCHAR(20) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_by_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "liens_mot_de_passe_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "liens_mot_de_passe_empreinte_key" ON "liens_mot_de_passe"("empreinte");

-- CreateIndex
CREATE INDEX "liens_mot_de_passe_user_id_idx" ON "liens_mot_de_passe"("user_id");

-- AddForeignKey
ALTER TABLE "liens_mot_de_passe" ADD CONSTRAINT "liens_mot_de_passe_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "liens_mot_de_passe" ADD CONSTRAINT "liens_mot_de_passe_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
