// Derniers imports Excel, sous la zone d'import.
//
// Reconstitués côté serveur depuis le journal d'audit (cf.
// backend/src/controllers/importHistorique.controller.js). Chacun voit ses
// imports ; superviseurs et admins voient ceux de tout le monde.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { History, ChevronDown, FileSpreadsheet, ShieldAlert } from 'lucide-react';
import { Card, Spinner } from '../../components/ui';
import SpecimenIcon from '../../components/SpecimenIcon';
import { useApiQuery } from '../../hooks/useApiQuery';
import { useT, interpolate } from '../../lib/i18n';

const PAS = 10;

function dateHeure(iso) {
  const d = new Date(iso);
  return `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export default function HistoriqueImports({ version = 0 }) {
  const t = useT();
  const [limite, setLimite] = useState(PAS);
  const [ouvert, setOuvert] = useState(true);
  const { data, loading } = useApiQuery('/import/historique', {
    params: { limit: limite },
    deps:   [version],
  });

  const items = data?.items ?? [];

  return (
    <Card padding="sm">
      <button type="button" onClick={() => setOuvert((o) => !o)}
        className="w-full flex items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-2">
          <History size={15} className="text-fg-muted" />
          <span className="text-sm font-semibold text-fg">{t('importPage.historyTitle')}</span>
          {data && (
            <span className="text-2xs text-fg-subtle">
              {data.tous ? t('importPage.historyAll') : t('importPage.historyMine')}
            </span>
          )}
        </span>
        <ChevronDown size={14} className={`text-fg-subtle transition-transform ${ouvert ? 'rotate-180' : ''}`} />
      </button>

      {ouvert && (
        <div className="mt-3">
          {loading && !data ? (
            <Spinner.Block height="h-16" />
          ) : items.length === 0 ? (
            <p className="text-xs text-fg-subtle text-center py-4">{t('importPage.historyEmpty')}</p>
          ) : (
            <ul className="divide-y divide-border">
              {items.map((imp, i) => (
                <li key={`${imp.date}-${i}`} className="py-2.5 flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {imp.type && imp.type !== 'moustique'
                      ? <SpecimenIcon type={imp.type} size={15} className="flex-shrink-0 mt-0.5" />
                      : <FileSpreadsheet size={15} className="text-success flex-shrink-0 mt-0.5" />}
                    <div className="min-w-0">
                      <p className="text-sm text-fg font-medium truncate" title={imp.fichier ?? ''}>
                        {imp.fichier ?? t('importPage.historyNoName')}
                      </p>
                      <p className="text-xs text-fg-subtle">
                        {dateHeure(imp.date)}
                        {data?.tous && imp.auteur && <> · {imp.auteur}</>}
                      </p>
                      <p className="text-xs text-fg-muted mt-0.5 flex flex-wrap gap-x-2">
                        {imp.missions.map((m) => (
                          <Link key={m.id} to={`/missions/${m.id}`} className="text-primary hover:underline font-mono">
                            {m.ordreMission ?? `#${m.id}`}
                          </Link>
                        ))}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end flex-shrink-0">
                    <span className="text-2xs px-1.5 py-0.5 rounded bg-success/10 text-success font-semibold">
                      {interpolate(t('importPage.importedCount'), { n: imp.importes })}
                    </span>
                    {imp.ignorees > 0 && (
                      <span className="text-2xs px-1.5 py-0.5 rounded bg-danger/10 text-danger font-semibold">
                        {interpolate(t('importPage.skippedCount'), { n: imp.ignorees })}
                      </span>
                    )}
                    {imp.force && (
                      <span className="flex items-center gap-1 text-2xs px-1.5 py-0.5 rounded bg-warning/10 text-warning font-semibold"
                        title={t('importPage.historyForcedHint')}>
                        <ShieldAlert size={10} /> {t('importPage.historyForced')}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {data?.plus && (
            <button type="button" onClick={() => setLimite((n) => n + PAS)}
              className="flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg mt-2">
              <ChevronDown size={13} /> {t('importPage.historyMore')}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}
