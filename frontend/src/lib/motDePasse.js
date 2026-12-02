// Politique de mot de passe, alignée sur `passwordStr` du backend
// (backend/src/schemas/auth.schema.js) : 10 caractères, au moins une lettre
// et un chiffre. Le serveur reste juge ; ceci sert à guider la saisie.

/** Liste des règles non respectées : 'longueur', 'lettre', 'chiffre'. */
export function erreursMotDePasse(mdp) {
  const s = String(mdp ?? '');
  const erreurs = [];
  if (s.length < 10)       erreurs.push('longueur');
  if (!/[a-zA-Z]/.test(s)) erreurs.push('lettre');
  if (!/[0-9]/.test(s))    erreurs.push('chiffre');
  return erreurs;
}

/** Adresse complète du lien à transmettre ; le code va dans le fragment. */
export const urlDuLien = (code, origine = window.location.origin) => `${origine}/mot-de-passe#${code}`;
