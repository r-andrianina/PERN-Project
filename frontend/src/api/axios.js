// frontend/src/api/axios.js
// Instance Axios centralisée. La session voyage dans un cookie HttpOnly
// (2026-12-10) : le navigateur l'envoie seul, aucun script ne le lit.

import axios from 'axios';
import { toast } from '../lib/toast';
import useConnectionStore from '../store/connectionStore';
import { urlDeConnexion, CLES_SESSION } from '../lib/session';
import { tCourant } from '../lib/i18n';

// withCredentials : envoie le cookie de session (en dev, 5173 → 3000 est
// une autre origine). X-SM-Client : exigé par le serveur sur toute écriture
// authentifiée par cookie — un formulaire d'un autre site ne peut pas
// l'ajouter (protection CSRF, cf. backend/src/utils/sessionCookie.js).
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', 'X-SM-Client': '1' },
});

// Garde : évite d'empiler redirections + toasts quand plusieurs requêtes
// échouent en 401 simultanément (F3).
let isRedirecting401 = false;

// Intercepteur réponse — gestion centralisée des erreurs
api.interceptors.response.use(
  (response) => {
    // Toute requête qui aboutit prouve que le serveur est de nouveau joignable
    useConnectionStore.getState().setUp();
    return response;
  },
  (error) => {
    // Une requête ANNULÉE par l'appelant n'est pas un échec (2026-09-17).
    // Elle n'a pas de `response` et tomberait donc dans la branche « panne
    // réseau » ci-dessous, qui lèverait le bandeau « serveur injoignable ».
    // Depuis que la recherche annule la requête précédente à chaque frappe,
    // cela afficherait une panne par caractère tapé.
    if (axios.isCancel(error)) return Promise.reject(error);

    const status  = error.response?.status;
    const message = error.response?.data?.error;

    if (!error.response) {
      // Aucune réponse du tout : panne réseau, backend injoignable, timeout,
      // CORS bloqué… — signalé via <ConnectionBanner />, pas un toast (qui
      // spammerait un message par requête en échec au lieu d'un état global).
      useConnectionStore.getState().setDown();
    } else if (status === 401) {
      // Un 401 ne signifie "session expirée" QUE si une session était
      // ouverte. Sans session — ex: un /auth/login avec identifiants
      // invalides — c'est un rejet normal, pas une session qui expire ; on
      // laisse l'appelant (ex: authStore) afficher son propre message métier
      // au lieu de le masquer ici.
      const avaitSession = !!localStorage.getItem(CLES_SESSION.expiration);
      if (avaitSession && !isRedirecting401) {
        isRedirecting401 = true;
        localStorage.removeItem(CLES_SESSION.user);
        localStorage.removeItem(CLES_SESSION.expiration);
        toast.warning(tCourant('erreursGlobales.sessionExpiree'));
        // La page courante voyage dans l'URL : après reconnexion,
        // l'utilisateur revient là où il travaillait.
        const ici = window.location.pathname + window.location.search;
        setTimeout(() => { window.location.href = urlDeConnexion(ici); }, 1200);
      }
    } else if (status === 429) {
      // Rate limit atteint
      toast.error(message || tCourant('erreursGlobales.tropDeTentatives'));
    } else if (status >= 500) {
      // Erreur serveur inattendue
      toast.error(tCourant('erreursGlobales.erreurServeur'));
    }
    // Les erreurs 400/403/404/409 sont gérées localement par chaque composant

    return Promise.reject(error);
  }
);

export default api;
