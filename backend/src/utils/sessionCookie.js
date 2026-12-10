// backend/src/utils/sessionCookie.js
//
// Session dans un cookie HttpOnly (2026-12-10).
//
// Jusque-là, le JWT était renvoyé dans le corps de la réponse, rangé par
// l'écran dans localStorage et recopié dans l'adresse du flux de
// notifications (?token=…). Un script injecté dans la page pouvait donc le
// lire et l'emporter, et l'adresse finissait dans les journaux des
// intermédiaires. Le jeton vit maintenant dans un cookie que JavaScript ne
// peut pas lire ; l'écran ne connaît plus que l'heure d'expiration.
//
// Contre la falsification de requêtes (CSRF), deux barrières :
//   · SameSite=Strict — le navigateur n'envoie pas le cookie depuis un autre
//     site (en dev, localhost:5173 → localhost:3000 est le MÊME site : le port
//     ne compte pas) ;
//   · un en-tête maison exigé sur toute écriture authentifiée par cookie : un
//     formulaire d'un autre site ne peut pas l'ajouter, et un script d'un autre
//     site déclencherait un preflight CORS refusé.
//
// L'en-tête `Authorization: Bearer` reste accepté (tests, script de fumée,
// outils) : il ne s'obtient plus depuis le navigateur.

const jwt = require('jsonwebtoken');

const NOM_COOKIE    = 'sm_session';
const DUREE_MS      = 8 * 60 * 60 * 1000; // 8 h, comme le JWT
const ENTETE_CLIENT = 'x-sm-client';
const METHODES_SURES = new Set(['GET', 'HEAD', 'OPTIONS']);

// Secure seulement sur HTTPS : le NAS sert aussi l'application en HTTP sur le
// réseau interne, où un cookie Secure ne serait jamais renvoyé. `trust proxy`
// (app.js) fait que req.secure suit X-Forwarded-Proto posé par nginx.
// COOKIE_SECURE=true/false force le choix si un proxy amont masque le schéma.
function estSecurise(req) {
  if (process.env.COOKIE_SECURE === 'true')  return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return req.secure;
}

function optionsCookie(req) {
  return { httpOnly: true, sameSite: 'strict', secure: estSecurise(req), path: '/api' };
}

/** Signe un JWT de 8 h depuis un enregistrement utilisateur. */
function signerJeton(user) {
  return jwt.sign(
    {
      id:                 user.id,
      email:              user.email,
      role:               user.role,
      nom:                user.nom,
      prenom:             user.prenom,
      specimensAutorises: user.specimensAutorises,
    },
    process.env.JWT_SECRET,
    { expiresIn: '8h' },
  );
}

/**
 * Ouvre (ou prolonge) la session : pose le cookie et renvoie l'instant
 * d'expiration en millisecondes, seule information dont l'écran a besoin.
 */
function ouvrirSession(req, res, user) {
  const jeton = signerJeton(user);
  const { exp } = jwt.decode(jeton);
  res.cookie(NOM_COOKIE, jeton, { ...optionsCookie(req), maxAge: DUREE_MS });
  return exp * 1000;
}

function fermerSession(req, res) {
  res.clearCookie(NOM_COOKIE, optionsCookie(req));
}

/** Valeur d'un cookie dans l'en-tête Cookie (pas de dépendance cookie-parser). */
function lireCookie(req, nom = NOM_COOKIE) {
  const brut = req.headers.cookie;
  if (!brut) return null;
  for (const morceau of brut.split(';')) {
    const i = morceau.indexOf('=');
    if (i < 0) continue;
    if (morceau.slice(0, i).trim() === nom) {
      try { return decodeURIComponent(morceau.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/**
 * Jeton de la requête et sa provenance. L'en-tête Authorization passe en
 * premier : un outil qui l'envoie explicitement sait ce qu'il fait.
 */
function jetonDeLaRequete(req) {
  const entete = req.headers.authorization;
  if (entete && entete.startsWith('Bearer ')) {
    const jeton = entete.slice(7).trim();
    if (jeton) return { jeton, source: 'entete' };
  }
  const jeton = lireCookie(req);
  return jeton ? { jeton, source: 'cookie' } : { jeton: null, source: null };
}

/** Vrai si une écriture portée par le cookie n'a pas l'en-tête de l'application. */
function ecritureSansEntete(req, source) {
  return source === 'cookie' && !METHODES_SURES.has(req.method) && !req.headers[ENTETE_CLIENT];
}

module.exports = {
  NOM_COOKIE, ENTETE_CLIENT, DUREE_MS,
  signerJeton, ouvrirSession, fermerSession, lireCookie, jetonDeLaRequete, ecritureSansEntete,
};
