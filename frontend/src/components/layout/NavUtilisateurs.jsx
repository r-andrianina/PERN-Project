// Entrée « Utilisateurs » du menu (admins), avec une pastille quand des
// demandes « mot de passe oublié » attendent un lien (2026-12-02).
//
// Rendue SOUS SseProvider : MainLayout fournit le flux mais ne peut pas s'y
// abonner lui-même, d'où ce composant séparé.

import { useCallback, useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Users } from 'lucide-react';
import api from '../../api/axios';
import { toast } from '../../lib/toast';
import { useSse } from '../../lib/sseHooks';
import { useT, interpolate } from '../../lib/i18n';

export default function NavUtilisateurs({ onClick }) {
  const t = useT();
  const [n, setN] = useState(0);

  const charger = useCallback(async () => {
    try { setN((await api.get('/auth/users/demandes-reinit')).data.total); }
    catch { /* la pastille est un confort : jamais bloquante */ }
  }, []);

  useEffect(() => { charger(); }, [charger]);
  // Filet de sécurité si un événement SSE est manqué (flux coupé), et pour
  // que la pastille baisse après qu'un AUTRE admin a traité une demande.
  useEffect(() => {
    const id = setInterval(charger, 5 * 60 * 1000);
    return () => clearInterval(id);
  }, [charger]);

  useSse('reinit_demandee', () => {
    charger();
    toast.info(t('lienMdp.nouvelleDemande'));
  });

  return (
    <NavLink
      to="/utilisateurs"
      onClick={onClick}
      className={({ isActive }) =>
        `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
          isActive ? 'bg-primary text-fg-on-primary shadow-card' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Users size={17} className={isActive ? 'text-fg-on-primary' : 'text-role-admin'} />
          <span className="flex-1">{t('nav.utilisateurs')}</span>
          {n > 0 && (
            <span
              title={interpolate(t(n > 1 ? 'lienMdp.demandesTitre' : 'lienMdp.demandeTitre'), { n })}
              className="min-w-[20px] h-5 px-1.5 rounded-full bg-warning text-white text-2xs font-bold flex items-center justify-center"
            >
              {n}
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}
