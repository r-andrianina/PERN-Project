-- Culicoides : type de spécimen à part entière (table et écrans dédiés),
-- comme les phlébotomes. Seule dans sa migration : une valeur d'enum ajoutée
-- ne peut pas servir avant la fin de la transaction qui l'a créée.
ALTER TYPE "TypeSpecimenTaxon" ADD VALUE IF NOT EXISTS 'culicoide';
