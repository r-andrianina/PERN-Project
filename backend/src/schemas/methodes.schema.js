const { z } = require('zod');

const intId    = z.coerce.number().int().positive();
const optIntId = intId.optional().nullable();
const optFloat = z.coerce.number().optional().nullable();
// Date de collecte : "AAAA-MM-JJ" (<input type="date">). Une heure éventuelle
// ("AAAA-MM-JJTHH:mm", ancien formulaire) est acceptée et ignorée.
// datePose n'est plus acceptée : elle découle du type (utils/nuitPiege.js).
const dateStr = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/, 'Date attendue au format AAAA-MM-JJ')
  .optional().nullable();

const INTERIEUR_EXTERIEUR = ['interieur', 'exterieur'];

const createMethode = z.object({
  localiteId:          intId,
  typeMethodeId:       intId,
  typeHabitatId:       optIntId,
  typeEnvironnementId: optIntId,
  interieurExterieur:  z.enum(INTERIEUR_EXTERIEUR).optional().nullable(),
  latitude:            optFloat,
  longitude:           optFloat,
  altitudeM:           optFloat,
  dateReleve:          dateStr,
  notes:               z.string().max(5000).optional().nullable(),
});

const updateMethode = createMethode
  .omit({ localiteId: true })
  .partial()
  .refine(d => Object.keys(d).length > 0, { message: 'Aucune modification fournie' });

module.exports = { createMethode, updateMethode };
