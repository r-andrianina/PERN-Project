// Journal des déplacements d'un spécimen entre boîtes, plaques et positions
// (audit 2026-12-09). Lu depuis GET /<type>/:id/mouvements ; rechargé quand
// le rangement actuel change (après une modification sur la fiche).
import { useEffect, useState } from 'react';
import { History, ArrowRight } from 'lucide-react';
import api from '../api/axios';
import { Card } from './ui';
import { SidebarSection } from './SpecimenDetailParts';
import { useT } from '../lib/i18n';

const emplacement = (code, position, vide) => {
  if (!code) return vide;
  return position ? `${code} · ${position}` : code;
};

export default function HistoriqueDeplacements({ endpoint, cle }) {
  const t = useT();
  const [mouvements, setMouvements] = useState(null);
  const [erreur, setErreur] = useState(false);

  useEffect(() => {
    let actif = true;
    api.get(`${endpoint}/mouvements`)
      .then((r) => { if (actif) { setMouvements(r.data.mouvements || []); setErreur(false); } })
      .catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [endpoint, cle]);

  const vide = t('historiqueDeplacements.horsContainer');

  return (
    <Card padding="sm" level="secondary">
      <SidebarSection icon={History} iconClass="text-fg-muted" label={t('historiqueDeplacements.titre')}>
        {erreur && <p className="text-xs text-danger">{t('historiqueDeplacements.erreur')}</p>}
        {!erreur && mouvements === null && <p className="text-xs text-fg-subtle">…</p>}
        {!erreur && mouvements?.length === 0 && (
          <p className="text-xs text-fg-subtle">{t('historiqueDeplacements.aucun')}</p>
        )}
        {!erreur && mouvements?.length > 0 && (
          <ul className="space-y-2">
            {mouvements.map((mv) => (
              <li key={mv.id} className="text-xs">
                <div className="flex items-center gap-1.5 flex-wrap font-mono">
                  <span className="text-fg-muted">{emplacement(mv.ancienContainerCode, mv.anciennePosition, vide)}</span>
                  <ArrowRight size={11} className="text-fg-subtle shrink-0" />
                  <span className="text-fg">{emplacement(mv.nouveauContainerCode, mv.nouvellePosition, vide)}</span>
                </div>
                <div className="text-fg-subtle">
                  {new Date(mv.createdAt).toLocaleString(t('common.locale'), { dateStyle: 'short', timeStyle: 'short' })}
                  {mv.user && ` · ${mv.user.prenom} ${mv.user.nom}`}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SidebarSection>
    </Card>
  );
}
