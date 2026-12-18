// Barre de suppression en masse — cf. hooks/useSuppressionGroupee.jsx.
import { Trash2, Square, CheckSquare } from 'lucide-react';
import { Button } from './ui';
import { interpolate } from '../lib/i18n';

export default function BarreSuppression({ t, rows, total, recherche, selection, pageEntiere, enCours, pasAJour = false, basculerPage, supprimerSelection, supprimerFiltre }) {
  const aSelection = selection.size > 0;
  const aFiltre = recherche.length > 0;

  if (!aSelection && !aFiltre) {
    if (rows.length === 0) return null;
    return (
      <div className="flex items-center gap-1.5 pt-2">
        <button onClick={basculerPage}
          className="flex items-center gap-1.5 text-xs text-fg-subtle hover:text-fg-muted transition-colors">
          <Square size={12} />
          {interpolate(t('specimenList.selectRowsHint'), { n: rows.length })}
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2 flex-wrap pt-2">
      {rows.length > 0 && (
        <button onClick={basculerPage}
          className="flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg transition-colors border border-border rounded-lg px-2.5 py-1.5">
          {pageEntiere ? <CheckSquare size={13} className="text-primary" /> : <Square size={13} />}
          {pageEntiere ? t('specimenList.deselectPage') : interpolate(t('specimenList.selectPageN'), { n: rows.length })}
        </button>
      )}
      {aSelection && (
        <span className="text-xs font-medium text-fg-muted bg-surface-2 border border-border rounded-lg px-2.5 py-1.5">
          {interpolate(t('specimenList.selectedCount'), { n: selection.size })}
        </span>
      )}
      {aSelection && (
        <Button variant="danger" size="sm" icon={Trash2} disabled={enCours} onClick={supprimerSelection}>
          {enCours ? t('specimenList.deleting') : interpolate(t('specimenList.deleteSelection'), { n: selection.size })}
        </Button>
      )}
      {aSelection && aFiltre && <span className="text-border-strong text-lg leading-none select-none">|</span>}
      {aFiltre && (
        <Button variant="ghost" size="sm" icon={Trash2} disabled={enCours || pasAJour || total === 0} onClick={supprimerFiltre}
          className="text-danger hover:bg-danger/10 hover:text-danger">
          {interpolate(t('specimenList.deleteFilteredResults'), { n: total })}
        </Button>
      )}
    </div>
  );
}
