// Lien à usage unique pour choisir son mot de passe (2026-12-02).
//
// Remplace l'ancienne modale où l'admin TAPAIT le nouveau mot de passe, puis
// le transmettait en clair. L'admin génère maintenant un lien et l'envoie ;
// la personne choisit elle-même son mot de passe.
//
// Deux entrées :
//   · `lien` fourni  → on vient de créer le compte : lien d'activation à afficher ;
//   · `lien` absent  → bouton « Générer le lien » (réinitialisation, 24 h).

import { useState } from 'react';
import { KeyRound, X, Copy, Check, Loader2, Link2 } from 'lucide-react';
import api from '../../api/axios';
import { toast } from '../../lib/toast';
import { useT, interpolate } from '../../lib/i18n';
import { urlDuLien } from '../../lib/motDePasse';

export default function LienMotDePasseModal({ user, lien: lienInitial, onClose, onGenere }) {
  const t = useT();
  const [lien, setLien]       = useState(lienInitial ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState(null);
  const [copie, setCopie]     = useState(false);

  const generer = async () => {
    setError(null); setLoading(true);
    try {
      const { data } = await api.post(`/auth/users/${user.id}/lien-mot-de-passe`);
      setLien(data);
      onGenere?.();
    } catch (err) {
      setError(err.response?.data?.error || t('utilisateursPage.errorGeneric'));
    } finally {
      setLoading(false);
    }
  };

  const url = lien ? urlDuLien(lien.code) : '';
  const activation = lien?.motif === 'activation';

  const copier = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopie(true);
      setTimeout(() => setCopie(false), 2000);
    } catch {
      // Presse-papiers refusé (page non sécurisée, permission) : l'admin
      // peut toujours sélectionner le texte du champ.
      toast.warning(t('lienMdp.copieImpossible'));
    }
  };

  const expiration = lien && new Date(lien.expiresAt).toLocaleString(t('common.locale'), {
    dateStyle: 'medium', timeStyle: 'short',
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto">
      <div role="dialog" aria-modal="true" aria-labelledby="lien-mdp-titre"
        className="bg-surface rounded-2xl shadow-2xl w-full max-w-md overflow-hidden my-4 sm:my-auto sm:mt-16">
        <div className="bg-gradient-to-r from-amber-500 to-amber-400 px-6 py-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-surface/20 flex items-center justify-center">
              <KeyRound size={16} className="text-white" />
            </div>
            <div>
              <h2 id="lien-mdp-titre" className="text-base font-bold text-white">
                {t(activation ? 'lienMdp.titreActivation' : 'lienMdp.titre')}
              </h2>
              <p className="text-xs text-amber-100">{user.prenom} {user.nom}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={t('utilisateursPage.close')}
            className="p-1.5 text-white/70 hover:text-white hover:bg-surface/20 rounded-lg">
            <X size={18} />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && <div className="p-3 bg-danger/10 border border-danger/20 rounded-xl text-sm text-danger">{error}</div>}

          {!lien ? (
            <>
              <p className="text-sm text-fg-muted leading-relaxed">{t('lienMdp.explication')}</p>
              <ul className="text-xs text-fg-subtle space-y-1 list-disc pl-4">
                <li>{t('lienMdp.pointUnique')}</li>
                <li>{t('lienMdp.pointRemplace')}</li>
                <li>{t('lienMdp.pointAncien')}</li>
              </ul>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={onClose} className="btn-secondary">{t('utilisateursPage.cancel')}</button>
                <button type="button" onClick={generer} disabled={loading} className="btn-primary">
                  {loading ? <Loader2 size={15} className="animate-spin" /> : <Link2 size={15} />}
                  {t('lienMdp.generer')}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-fg-muted leading-relaxed">
                {interpolate(t(activation ? 'lienMdp.aTransmettreActivation' : 'lienMdp.aTransmettre'), { prenom: user.prenom })}
              </p>
              <div className="flex gap-2">
                <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label={t('lienMdp.titre')}
                  className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-xl border border-border-strong bg-surface-2 text-fg" />
                <button type="button" onClick={copier} className="btn-primary whitespace-nowrap">
                  {copie ? <Check size={15} /> : <Copy size={15} />}
                  {t(copie ? 'lienMdp.copie' : 'lienMdp.copier')}
                </button>
              </div>
              <p className="text-xs text-fg-subtle">
                {interpolate(t('lienMdp.expire'), { date: expiration })}
              </p>
              <p className="text-xs text-warning">{t('lienMdp.uneSeuleFois')}</p>
              <div className="flex justify-end pt-1">
                <button type="button" onClick={onClose} className="btn-secondary">{t('utilisateursPage.close')}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
