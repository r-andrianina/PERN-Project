// Outils de session côté navigateur : expiration de la session et page de
// retour après reconnexion. Fonctions pures, testées dans session.test.js.
//
// Le jeton lui-même est dans un cookie HttpOnly (2026-12-10) : l'écran ne
// le voit jamais. Le serveur renvoie l'échéance (`expiresAt`, en ms) à la
// connexion et à chaque prolongation ; c'est elle qui est conservée ici.

/** Fenêtre d'avertissement avant l'expiration de la session. */
export const AVERTIR_AVANT_MS = 10 * 60 * 1000;

/** Clés localStorage de la session (profil et échéance, jamais le jeton). */
export const CLES_SESSION = { user: 'user', expiration: 'sessionExpireAt' };

const PAGE_PAR_DEFAUT = '/dashboard';

/** Échéance lue depuis le stockage, en millisecondes, ou null si illisible. */
export function lireExpiration(valeur) {
  if (valeur === null || valeur === undefined || valeur === '') return null;
  const n = Number(valeur);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Vrai si la session est expirée (une échéance inconnue compte comme expirée). */
export function sessionExpiree(expiresAt, maintenant = Date.now()) {
  return !Number.isFinite(expiresAt) || expiresAt <= maintenant;
}

/**
 * Chemin interne sûr pour revenir après connexion. Refuse tout ce qui
 * sortirait de l'application (`//site`, `https://…`, `/\site`) : sans ce
 * filtre, un lien `/login?retour=//site-pirate` enverrait l'utilisateur
 * ailleurs juste après qu'il a saisi son mot de passe.
 */
export function cheminDeRetour(retour) {
  if (typeof retour !== 'string' || !retour.startsWith('/')) return PAGE_PAR_DEFAUT;
  if (retour.startsWith('//') || retour.startsWith('/\\')) return PAGE_PAR_DEFAUT;
  if (retour === '/' || retour.startsWith('/login')) return PAGE_PAR_DEFAUT;
  return retour;
}

/** Adresse de la page de connexion, qui ramènera ensuite à `chemin`. */
export function urlDeConnexion(chemin) {
  const retour = cheminDeRetour(chemin);
  return retour === PAGE_PAR_DEFAUT ? '/login' : `/login?retour=${encodeURIComponent(retour)}`;
}
