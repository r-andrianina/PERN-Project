// backend/src/middlewares/rateLimiter.js
// Protection contre les attaques par force brute sur les routes d'authentification.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Réponse 429 commune aux deux limiteurs de connexion.
const refuserConnexion = (req, res, next, options) => {
  res.set('Retry-After', String(Math.ceil(options.windowMs / 1000)));
  res.status(429).json(options.message);
};

// Email tel que le compte le stocke : le limiteur passe AVANT la validation
// Zod qui le normalise, et « Alice@x » / « alice@x » ne doivent pas avoir
// chacun leurs 5 essais.
const emailSoumis = (req) => String(req.body?.email ?? '').trim().toLowerCase();

// 5 échecs max par COMPTE et par IP toutes les 15 minutes sur /auth/login.
//
// La clé était l'IP seule jusqu'au 2026-12-02 : derrière le NAT de l'institut,
// plusieurs postes partagent une adresse, et les fautes de frappe de quelques
// collègues bloquaient la connexion de tout le monde pendant 15 minutes.
// Chaque personne a désormais son propre quota ; `loginIpLimiter` ci-dessous
// borne ce qu'une même IP peut essayer en changeant d'email à chaque fois.
const loginLimiter = rateLimit({
  windowMs:         15 * 60 * 1000, // 15 minutes
  max:              5,
  standardHeaders:  'draft-7',       // envoie Retry-After + RateLimit-* headers
  legacyHeaders:    false,
  skipSuccessfulRequests: true,       // une connexion réussie ne consomme pas le quota
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${emailSoumis(req)}`,
  message: {
    error: 'Trop de tentatives de connexion — réessayez dans 15 minutes.',
    retryAfter: '15 minutes',
  },
  handler: refuserConnexion,
});

// Plafond par IP, tous emails confondus : un balayage d'adresses (un essai par
// compte) contourne le quota par compte. 30 échecs en 15 minutes laissent de
// la marge à un bureau entier qui se trompe, pas à un balayage.
const loginIpLimiter = rateLimit({
  windowMs:         15 * 60 * 1000,
  max:              30,
  standardHeaders:  'draft-7',
  legacyHeaders:    false,
  skipSuccessfulRequests: true,
  message: {
    error: 'Trop de tentatives de connexion depuis ce poste — réessayez dans 15 minutes.',
    retryAfter: '15 minutes',
  },
  handler: refuserConnexion,
});

// Rate limit général pour les routes publiques (inscription, etc.)
const publicLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max:      20,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  message: { error: 'Trop de requêtes — réessayez dans une minute.' },
});

// /recherche/specimens : requête non paginée côté DB (charge puis tranche en
// mémoire), sans throttling jusqu'ici — un compte peut la spammer sans coût.
// Clé par utilisateur (pas par IP) car ces routes sont toujours authentifiées
// et plusieurs comptes peuvent partager une IP (institut derrière un NAT).
const searchLimiter = rateLimit({
  windowMs:        60 * 1000, // 1 minute
  max:             60,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  // ipKeyGenerator() normalise l'IPv6 (évite le contournement par variation
  // de suffixe) — requis par express-rate-limit dès qu'un keyGenerator
  // personnalisé peut retomber sur l'IP brute.
  keyGenerator:    (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
  message: { error: 'Trop de requêtes de recherche — réessayez dans une minute.' },
});

// /recherche/specimens/export : génère un classeur Excel complet à partir de
// l'intégralité des résultats filtrés — plus coûteux, quota plus serré.
const exportLimiter = rateLimit({
  windowMs:        5 * 60 * 1000, // 5 minutes
  max:             10,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  // ipKeyGenerator() normalise l'IPv6 (évite le contournement par variation
  // de suffixe) — requis par express-rate-limit dès qu'un keyGenerator
  // personnalisé peut retomber sur l'IP brute.
  keyGenerator:    (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
  message: { error: 'Trop d\'exports — réessayez dans quelques minutes.' },
});

// /import/* : de loin l'endpoint le plus coûteux de l'API — jusqu'à 25 Mo
// téléversés, un classeur entier chargé en RAM, puis une transaction qui écrit
// des milliers de lignes. Il n'avait aucun throttling, alors que les routes de
// recherche et d'export en ont un depuis longtemps : un seul compte pouvait
// saturer la mémoire et le pool de connexions du backend.
// Quota volontairement large pour l'usage réel (on importe quelques fichiers par
// séance, pas quelques dizaines par minute) mais suffisant pour couper une boucle.
const importLimiter = rateLimit({
  windowMs:        10 * 60 * 1000, // 10 minutes
  max:             20,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  // Clé par utilisateur : l'institut est derrière un NAT, plusieurs comptes
  // partagent la même IP publique (cf. searchLimiter).
  keyGenerator:    (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
  message: { error: "Trop d'imports lancés — patientez quelques minutes avant de réessayer." },
});

// /import/*/validate et /import/*/corrige : lecture seule, mais même coût de
// chargement du classeur. Quota séparé et plus large que celui de l'import :
// la correction en ligne fait relancer l'analyse après chaque série de
// corrections, et ces relances ne doivent pas épuiser le quota d'IMPORT de
// l'utilisateur au moment où son fichier est enfin propre.
const analyseLimiter = rateLimit({
  windowMs:        10 * 60 * 1000, // 10 minutes
  max:             60,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  keyGenerator:    (req) => (req.user?.id ? String(req.user.id) : ipKeyGenerator(req.ip)),
  message: { error: "Trop d'analyses lancées — patientez quelques minutes avant de réessayer." },
});

// « Mot de passe oublié » : chaque demande compte, réussie ou non (la réponse
// est toujours 200). 5 par quart d'heure et par poste suffisent largement.
const reinitLimiter = rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             5,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  message: { error: 'Trop de demandes — réessayez dans 15 minutes.' },
});

// Vérification / utilisation d'un lien : un code de 256 bits ne se devine
// pas, mais on borne quand même les échecs (liens expirés ou faux).
const lienLimiter = rateLimit({
  windowMs:        15 * 60 * 1000,
  max:             20,
  standardHeaders: 'draft-7',
  legacyHeaders:   false,
  skipSuccessfulRequests: true,
  message: { error: 'Trop de tentatives — réessayez dans 15 minutes.' },
});

module.exports = { reinitLimiter, lienLimiter, loginLimiter, loginIpLimiter, publicLimiter, searchLimiter, exportLimiter, importLimiter, analyseLimiter };
