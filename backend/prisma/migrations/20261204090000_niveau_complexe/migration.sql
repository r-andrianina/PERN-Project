-- Niveau « complexe » (complexe / groupe d'espèces sœurs) dans le dictionnaire
-- taxonomique, entre sous_genre et espece. Ajout de valeur d'enum seulement :
-- aucune donnée n'est touchée. La création des complexes et le rattachement
-- des fiches existantes passent par scripts/complexes-especes.js (à blanc
-- d'abord), lancé à la main après le déploiement.
ALTER TYPE "NiveauTaxonomique" ADD VALUE IF NOT EXISTS 'complexe' BEFORE 'espece';
