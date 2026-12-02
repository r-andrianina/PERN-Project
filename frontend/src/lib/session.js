// Outils de session côté navigateur : expiration du jeton et page de retour
// après reconnexion. Fonctions pures, testées dans session.test.js.

/** Fenêtre d'avertissement avant l'expiration du jeton. */
export const AVERTIR_AVANT_MS = 10 * 60 * 1000;

const PAGE_PAR_DEFAUT = '/dashboard';

/**
 * Instant d'expiration du JWT, en millisecondes, ou null si le jeton est
 * illisible. On lit seulement la charge utile : la signature est vérifiée par
 * le serveur, ici il ne s'agit que de savoir QUAND prévenir l'utilisateur.
 */
export function expirationDuJeton(jeton) {
  try {
    const charge = String(jeton).split('.')[1];
    const base64 = charge.replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Vrai si le jeton est expiré (un jeton illisible est traité comme expiré). */
export function jetonExpire(jeton, maintenant = Date.now()) {
  const exp = expirationDuJeton(jeton);
  return exp === null || exp <= maintenant;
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
