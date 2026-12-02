// frontend/src/store/authStore.js
// État global d'authentification avec Zustand

import { create } from 'zustand';
import api from '../api/axios';
import { t } from '../lib/i18n';
import useLangStore from './languageStore';
import { jetonExpire } from '../lib/session';

// Un jeton déjà expiré à l'ouverture de l'application est oublié tout de
// suite : sans cela, la page s'affichait vide, la première requête revenait
// en 401, et l'utilisateur voyait « Session expirée » puis un rechargement.
const jetonInitial = (() => {
  const jeton = localStorage.getItem('token');
  if (jeton && jetonExpire(jeton)) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    return null;
  }
  return jeton;
})();

const useAuthStore = create((set) => ({
  // État initial — récupéré depuis localStorage si déjà connecté
  user:  jetonInitial ? (JSON.parse(localStorage.getItem('user')) || null) : null,
  token: jetonInitial,
  isLoading: false,
  error: null,
  isNetworkError: false,

  // =============================================================
  //  LOGIN
  // =============================================================
  login: async (email, password) => {
    set({ isLoading: true, error: null, isNetworkError: false });
    try {
      const res = await api.post('/auth/login', { email, password });
      const { token, user } = res.data;

      // Persister dans localStorage
      localStorage.setItem('token', token);
      localStorage.setItem('user', JSON.stringify(user));

      // user contient déjà specimensAutorises depuis la réponse login
      set({ token, user, isLoading: false, error: null, isNetworkError: false });
      return { success: true };

    } catch (err) {
      // Pas de réponse du tout (panne réseau/serveur injoignable/timeout) vs
      // une réponse HTTP avec un message métier (identifiants invalides…) —
      // deux cas très différents, affichés différemment par LoginPage.
      const isNetworkError = !err.response;
      const message = err.response?.data?.error || t('authStore.connectionError', useLangStore.getState().lang);
      set({ isLoading: false, error: message, isNetworkError });
      return { success: false, error: message, isNetworkError };
    }
  },

  // =============================================================
  //  OUVRIR SESSION
  //  Après un mot de passe choisi via un lien : le serveur renvoie déjà un
  //  jeton, inutile de redemander le mot de passe qu'on vient de saisir.
  // =============================================================
  ouvrirSession: (token, user) => {
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
    set({ token, user, isLoading: false, error: null, isNetworkError: false });
  },

  // =============================================================
  //  LOGOUT
  // =============================================================
  logout: () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    set({ user: null, token: null, error: null });
  },

  // =============================================================
  //  UPDATE USER (SSE permissions_changed)
  //  Met à jour les données utilisateur en mémoire + localStorage
  //  sans forcer une reconnexion complète.
  // =============================================================
  updateUser: (patch) =>
    set((state) => {
      const updated = { ...state.user, ...patch };
      localStorage.setItem('user', JSON.stringify(updated));
      return { user: updated };
    }),

  // =============================================================
  //  SET TOKEN
  //  Remplace le JWT courant (ex: token ré-émis après changement de
  //  mot de passe) sans forcer une reconnexion.
  // =============================================================
  setToken: (token) => {
    localStorage.setItem('token', token);
    set({ token });
  },

  // =============================================================
  //  CLEAR ERROR
  // =============================================================
  clearError: () => set({ error: null, isNetworkError: false }),
}));

export default useAuthStore;