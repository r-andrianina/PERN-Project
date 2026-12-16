// Page publique ouverte par un lien à usage unique : /mot-de-passe#<code>.
//
// Sert à la fois à la réinitialisation (lien généré par un admin après une
// demande « mot de passe oublié ») et à l'activation d'un compte créé par un
// admin. Le code voyage dans le fragment d'URL (#…), que le navigateur
// n'envoie jamais au serveur web : il n'apparaît pas dans ses journaux.

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, AlertCircle, KeyRound, Check } from 'lucide-react';
import api from '../../api/axios';
import useAuthStore from '../../store/authStore';
import { Spinner } from '../../components/ui';
import { useT, interpolate } from '../../lib/i18n';
import { erreursMotDePasse } from '../../lib/motDePasse';

const inputCls = 'w-full px-3.5 py-2.5 text-sm border border-border-strong rounded-xl bg-surface text-fg focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-colors';

// Lecture SANS effet de bord : React (mode strict) appelle deux fois
// l'initialiseur d'un useState. Le code est retiré de la barre d'adresse
// ensuite, dans un effet, pour ne rester ni dans l'historique ni dans une
// capture d'écran.
const lireCode = () => window.location.hash.replace(/^#/, '');

export default function ChoisirMotDePassePage() {
  const t = useT();
  const navigate = useNavigate();
  const ouvrirSession = useAuthStore((s) => s.ouvrirSession);

  const [code]                = useState(lireCode);
  const [etat, setEtat]       = useState(code ? 'verification' : 'invalide');
  const [infos, setInfos]     = useState(null);
  const [erreur, setErreur]   = useState(null);
  const [mdp, setMdp]         = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [voir, setVoir]       = useState(false);
  const [envoi, setEnvoi]     = useState(false);

  useEffect(() => {
    if (!code) return;
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    api.post('/auth/lien-mot-de-passe/verifier', { code })
      .then(({ data }) => { setInfos(data); setEtat('formulaire'); })
      .catch((err) => {
        setErreur(err.response?.data?.error || null);
        setEtat('invalide');
      });
  }, [code]);

  const regles = erreursMotDePasse(mdp);
  const differents = confirmation.length > 0 && confirmation !== mdp;
  const valide = regles.length === 0 && mdp === confirmation;

  const envoyer = async (e) => {
    e.preventDefault();
    if (!valide) return;
    setEnvoi(true); setErreur(null);
    try {
      const { data } = await api.post('/auth/lien-mot-de-passe/utiliser', { code, password: mdp });
      ouvrirSession(data.user, data.expiresAt);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err.response?.status === 410) setEtat('invalide');
      setErreur(err.response?.data?.error || t('choisirMdp.erreur'));
    } finally {
      setEnvoi(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary-800 via-primary-700 to-primary-500 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 bg-white rounded-2xl mb-4 shadow-lg">
            <img src="/icons/logo.png" alt="SpécimenManager" className="w-16 h-16 object-contain" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">SpécimenManager</h1>
        </div>

        <div className="bg-surface rounded-2xl shadow-2xl p-7">
          {etat === 'verification' && (
            <div className="flex justify-center py-6"><Spinner size={22} /></div>
          )}

          {etat === 'invalide' && (
            <div className="space-y-4">
              <div className="p-3 bg-danger/10 border border-danger/20 rounded-xl flex items-start gap-2.5">
                <AlertCircle size={15} className="text-danger flex-shrink-0 mt-0.5" />
                <p className="text-sm text-danger">{erreur || t('choisirMdp.lienInvalide')}</p>
              </div>
              <Link to="/login" className="btn-secondary w-full justify-center">{t('choisirMdp.retourConnexion')}</Link>
            </div>
          )}

          {etat === 'formulaire' && infos && (
            <form onSubmit={envoyer} className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <KeyRound size={16} className="text-primary" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-fg">
                    {t(infos.motif === 'activation' ? 'choisirMdp.titreActivation' : 'choisirMdp.titre')}
                  </h2>
                  <p className="text-xs text-fg-subtle">
                    {interpolate(t('choisirMdp.bonjour'), { prenom: infos.prenom, email: infos.email })}
                  </p>
                </div>
              </div>

              {/* Champ caché : les gestionnaires de mots de passe associent ainsi le nouveau mot de passe au bon compte. */}
              <input type="email" value={infos.email} autoComplete="username" readOnly hidden />

              <div className="space-y-1.5">
                <label htmlFor="mdp" className="block text-xs font-semibold text-fg-muted">{t('choisirMdp.nouveau')}</label>
                <div className="relative">
                  <input id="mdp" type={voir ? 'text' : 'password'} value={mdp} onChange={(e) => setMdp(e.target.value)}
                    required autoComplete="new-password" autoFocus className={`${inputCls} pr-10`} />
                  <button type="button" onClick={() => setVoir(!voir)} aria-label={t('choisirMdp.afficher')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg-muted">
                    {voir ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <ul className="text-xs space-y-0.5 pt-1">
                  {['longueur', 'lettre', 'chiffre'].map((regle) => {
                    const ok = mdp.length > 0 && !regles.includes(regle);
                    return (
                      <li key={regle} className={`flex items-center gap-1.5 ${ok ? 'text-success' : 'text-fg-subtle'}`}>
                        <Check size={12} className={ok ? '' : 'opacity-30'} /> {t(`choisirMdp.regle_${regle}`)}
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="confirmation" className="block text-xs font-semibold text-fg-muted">{t('choisirMdp.confirmer')}</label>
                <input id="confirmation" type={voir ? 'text' : 'password'} value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)} required autoComplete="new-password"
                  className={inputCls} aria-invalid={differents} />
                {differents && <p className="text-xs text-danger">{t('choisirMdp.differents')}</p>}
              </div>

              {erreur && <p className="text-sm text-danger">{erreur}</p>}

              <button type="submit" disabled={!valide || envoi} className="btn-primary w-full justify-center">
                {envoi ? <Spinner size={15} /> : <Check size={15} />}
                {t('choisirMdp.valider')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
