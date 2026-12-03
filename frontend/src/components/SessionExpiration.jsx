// Prévient avant la fin de la session (jeton de 8 h) au lieu de couper net.
//
// Avant le 2026-12-02, l'expiration se découvrait au premier clic suivant :
// « Session expirée », rechargement, et un formulaire en cours de saisie
// perdu. Dix minutes avant la fin, un bandeau propose maintenant de prolonger
// (POST /auth/refresh, qui revérifie que le compte est toujours actif).
// À l'expiration, la session est fermée proprement : ProtectedRoute renvoie
// vers la connexion en retenant la page, où l'on revient ensuite.

import { useEffect, useState } from 'react';
import { Clock3 } from 'lucide-react';
import api from '../api/axios';
import useAuthStore from '../store/authStore';
import { toast } from '../lib/toast';
import { useT, interpolate } from '../lib/i18n';
import { expirationDuJeton, AVERTIR_AVANT_MS } from '../lib/session';

// Le minuteur d'un onglet en arrière-plan est ralenti par le navigateur : le
// retour sur l'onglet force donc un nouveau calcul (visibilitychange).
const INTERVALLE_MS = 15_000;

export default function SessionExpiration() {
  const t = useT();
  const token      = useAuthStore((s) => s.token);
  const setToken   = useAuthStore((s) => s.setToken);
  const updateUser = useAuthStore((s) => s.updateUser);
  const logout     = useAuthStore((s) => s.logout);

  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    const tic = () => setMaintenant(Date.now());
    const id = setInterval(tic, INTERVALLE_MS);
    document.addEventListener('visibilitychange', tic);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tic);
    };
  }, []);

  const expiration = token ? expirationDuJeton(token) : null;
  const reste = expiration === null ? null : expiration - maintenant;
  const expiree = reste !== null && reste <= 0;

  useEffect(() => {
    if (!expiree) return;
    logout();
    toast.warning(t('session.expiree'));
  }, [expiree, logout, t]);

  if (reste === null || expiree || reste > AVERTIR_AVANT_MS) return null;

  const prolonger = async () => {
    setEnCours(true);
    try {
      const { data } = await api.post('/auth/refresh');
      setToken(data.token);
      if (data.user) updateUser(data.user);
      setMaintenant(Date.now());
      toast.success(t('session.prolongee'));
    } catch (err) {
      // Un 401 (compte coupé entre-temps) est déjà traité par l'intercepteur.
      if (err.response?.status !== 401) toast.error(t('session.echec'));
    } finally {
      setEnCours(false);
    }
  };

  const minutes = Math.max(1, Math.ceil(reste / 60_000));

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9998] w-[calc(100%-2rem)] max-w-md
                 bg-surface border border-warning/40 shadow-card-lg rounded-xl px-4 py-3
                 flex items-center gap-3"
    >
      <Clock3 size={18} className="text-warning flex-shrink-0" />
      <p className="text-sm text-fg flex-1">
        {interpolate(t(minutes > 1 ? 'session.expireDans' : 'session.expireDansUne'), { n: minutes })}
      </p>
      <button
        type="button"
        onClick={prolonger}
        disabled={enCours}
        className="px-3 py-1.5 text-sm font-medium rounded-lg bg-primary text-fg-on-primary
                   hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap"
      >
        {t('session.prolonger')}
      </button>
    </div>
  );
}
