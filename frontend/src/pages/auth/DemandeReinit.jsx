// Panneau « Mot de passe oublié ? » de la page de connexion.
//
// Avant le 2026-12-02, il disait seulement « contactez un administrateur ».
// Il enregistre maintenant une demande : les admins la voient dans la gestion
// des utilisateurs et transmettent un lien à usage unique. La réponse du
// serveur est la même que l'email existe ou non.

import { useState } from 'react';
import { HelpCircle, CheckCircle2, Send } from 'lucide-react';
import api from '../../api/axios';
import { Spinner } from '../../components/ui';
import { useT } from '../../lib/i18n';

export default function DemandeReinit({ emailInitial, inputCls }) {
  const t = useT();
  const [email, setEmail]     = useState(emailInitial ?? '');
  const [envoi, setEnvoi]     = useState(false);
  const [envoyee, setEnvoyee] = useState(false);
  const [erreur, setErreur]   = useState(null);

  const envoyer = async (e) => {
    e.preventDefault();
    setEnvoi(true); setErreur(null);
    try {
      await api.post('/auth/mot-de-passe-oublie', { email });
      setEnvoyee(true);
    } catch (err) {
      setErreur(err.response?.data?.error || t('demandeReinit.erreur'));
    } finally {
      setEnvoi(false);
    }
  };

  if (envoyee) {
    return (
      <div role="status" className="mt-4 p-3 bg-success/10 border border-success/20 rounded-xl flex items-start gap-2.5">
        <CheckCircle2 size={15} className="text-success flex-shrink-0 mt-0.5" />
        <p className="text-xs text-fg-muted leading-relaxed">{t('demandeReinit.envoyee')}</p>
      </div>
    );
  }

  return (
    <form onSubmit={envoyer} className="mt-4 p-3 bg-info/10 border border-info/20 rounded-xl space-y-2.5">
      <div className="flex items-start gap-2.5">
        <HelpCircle size={15} className="text-info flex-shrink-0 mt-0.5" />
        <p className="text-xs text-fg-muted leading-relaxed">{t('demandeReinit.explication')}</p>
      </div>
      <input
        type="email" value={email} onChange={(e) => setEmail(e.target.value)}
        required autoComplete="email" placeholder="vous@pasteur.mg"
        aria-label={t('loginPage.email')} className={inputCls}
      />
      {erreur && <p className="text-xs text-danger">{erreur}</p>}
      <button type="submit" disabled={envoi} className="btn-secondary w-full justify-center">
        {envoi ? <Spinner size={14} /> : <Send size={14} />}
        {t('demandeReinit.bouton')}
      </button>
    </form>
  );
}
