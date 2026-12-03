// frontend/src/api/axios.js
// Instance Axios centralisée avec gestion automatique du token JWT

import axios from 'axios';
import { toast } from '../lib/toast';
import useConnectionStore from '../store/connectionStore';
import { urlDeConnexion } from '../lib/session';
import { tCourant } from '../lib/i18n';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1',
  headers: { 'Content-Type': 'application/json' },
});

// Intercepteur requête — ajoute le token JWT automatiquement
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error)
);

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
      // Un 401 ne signifie "session expirée" QUE si la requête portait un
      // token (donc était censée être authentifiée). Sans token — ex: un
      // /auth/login avec identifiants invalides — c'est un rejet normal,
      // pas une session qui expire ; on laisse l'appelant (ex: authStore)
      // afficher son propre message métier au lieu de le masquer ici.
      const hadToken = !!error.config?.headers?.Authorization;
      if (hadToken && !isRedirecting401) {
        isRedirecting401 = true;
        localStorage.removeItem('token');
        localStorage.removeItem('user');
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
