-- Phlébotomes : type de spécimen à part entière (table et écrans dédiés),
-- comme moustique, tique et puce. Seule dans sa migration : une valeur
-- d'enum ajoutée ne peut pas servir avant la fin de la transaction qui l'a
-- créée — la migration suivante l'utilise.
ALTER TYPE "TypeSpecimenTaxon" ADD VALUE IF NOT EXISTS 'phlebotome';
