// frontend/src/store/authStore.js
// État global d'authentification avec Zustand
//
// Depuis le 2026-12-10, le jeton de connexion vit dans un cookie HttpOnly
// posé par le serveur : aucun script de la page ne peut le lire, donc un
// script injecté ne peut plus l'emporter. L'écran ne garde que le profil et
// l'heure d'expiration de la session (`expiresAt`, en millisecondes), qui
// servent à savoir si l'on est connecté et quand prévenir avant la fin.

import { create } from 'zustand';
import api from '../api/axios';
import { t } from '../lib/i18n';
import useLangStore from './languageStore';
import { CLES_SESSION, lireExpiration, sessionExpiree } from '../lib/session';

const enregistrer = (user, expiresAt) => {
  localStorage.setItem(CLES_SESSION.user, JSON.stringify(user));
  localStorage.setItem(CLES_SESSION.expiration, String(expiresAt));
};

const oublier = () => {
  localStorage.removeItem(CLES_SESSION.user);
  localStorage.removeItem(CLES_SESSION.expiration);
};

// Session retrouvée à l'ouverture de l'application. Une session déjà expirée
// est oubliée tout de suite : sans cela, la page s'affichait vide, la
// première requête revenait en 401, et l'utilisateur voyait « Session
// expirée » puis un rechargement.
const sessionInitiale = (() => {
  // Ancien stockage (jeton en clair, avant le 2026-12-10) : on l'efface. Le
  // serveur n'a pas posé de cookie pour cette session, il faut se reconnecter.
  localStorage.removeItem('token');

  const expiresAt = lireExpiration(localStorage.getItem(CLES_SESSION.expiration));
  if (sessionExpiree(expiresAt)) {
    oublier();
    return { user: null, expiresAt: null };
  }
  try {
    const user = JSON.parse(localStorage.getItem(CLES_SESSION.user));
    return user ? { user, expiresAt } : { user: null, expiresAt: null };
  } catch {
    oublier();
    return { user: null, expiresAt: null };
  }
})();

const useAuthStore = create((set) => ({
  user:      sessionInitiale.user,
  expiresAt: sessionInitiale.expiresAt,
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
      const { user, expiresAt } = res.data;

      // user contient déjà specimensAutorises depuis la réponse login
      enregistrer(user, expiresAt);
      set({ user, expiresAt, isLoading: false, error: null, isNetworkError: false });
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
  //  Après un mot de passe choisi via un lien : le serveur a déjà posé le
  //  cookie, inutile de redemander le mot de passe qu'on vient de saisir.
  // =============================================================
  ouvrirSession: (user, expiresAt) => {
    enregistrer(user, expiresAt);
    set({ user, expiresAt, isLoading: false, error: null, isNetworkError: false });
  },

  // =============================================================
  //  LOGOUT
  //  Le cookie étant HttpOnly, seul le serveur peut l'effacer. Une panne
  //  réseau ne doit pas empêcher de quitter l'écran : on n'attend pas.
  // =============================================================
  logout: () => {
    api.post('/auth/logout').catch(() => {});
    oublier();
    set({ user: null, expiresAt: null, error: null });
  },

  // =============================================================
  //  UPDATE USER (SSE permissions_changed)
  //  Met à jour les données utilisateur en mémoire + localStorage
  //  sans forcer une reconnexion complète.
  // =============================================================
  updateUser: (patch) =>
    set((state) => {
      const updated = { ...state.user, ...patch };
      localStorage.setItem(CLES_SESSION.user, JSON.stringify(updated));
      return { user: updated };
    }),

  // =============================================================
  //  SET EXPIRATION
  //  Session prolongée ou jeton ré-émis après changement de mot de passe :
  //  le serveur a remplacé le cookie, on note la nouvelle échéance.
  // =============================================================
  setExpiration: (expiresAt) => {
    localStorage.setItem(CLES_SESSION.expiration, String(expiresAt));
    set({ expiresAt });
  },

  // =============================================================
  //  CLEAR ERROR
  // =============================================================
  clearError: () => set({ error: null, isNetworkError: false }),
}));

export default useAuthStore;
