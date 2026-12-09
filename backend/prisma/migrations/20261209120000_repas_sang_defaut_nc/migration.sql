-- Audit 2026-12-09 : un repas de sang non saisi était enregistré « N » (à jeun),
-- donc compté comme une observation. Le défaut devient « NC » (non contrôlé).
-- Les lignes existantes ne sont PAS modifiées (décision utilisateur : on ne peut
-- pas distinguer les vrais « à jeun » des valeurs par défaut).
ALTER TABLE "moustiques" ALTER COLUMN "repas_sang" SET DEFAULT 'NC';
ALTER TABLE "tiques" ALTER COLUMN "gorge" SET DEFAULT 'NC';
