// Suppression en masse d'une liste de spécimens (administrateur) : colonne de
// cases à cocher, « supprimer la sélection » et « supprimer tous les résultats
// du filtre ». Reprise de MoustiquesPage (2026-12-03) pour les tiques, via
// SpecimenListPage (barre : components/BarreSuppression.jsx). L'API attend
// DELETE /<pluriel>/bulk avec { ids } ou
// { filters: { search } } — les mêmes filtres que la liste affichée.

import { useEffect, useMemo, useState } from 'react';
import api from '../api/axios';
import BarreSuppression from '../components/BarreSuppression';
import { dialog } from '../lib/dialog';
import { toast } from '../lib/toast';
import { useT, interpolate } from '../lib/i18n';

/**
 * @param {object}   o
 * @param {boolean}  o.actif      false → aucune case, aucune barre
 * @param {string}   o.pluriel    segment d'URL ('tiques')
 * @param {object[]} o.rows       lignes de la page courante
 * @param {number}   o.total      nombre de résultats du filtre
 * @param {string}   o.recherche  filtre texte appliqué à la liste
 * @param {Function} o.apresSuppression  rappelé pour recharger la liste
 * @param {boolean}  [o.aJour=true]  false tant que la liste affichée ne
 *   correspond pas encore à `recherche` (saisie en attente, requête en vol) :
 *   `total` est alors celui de la recherche PRÉCÉDENTE, et « supprimer les N
 *   résultats filtrés » annoncerait un faux nombre.
 */
export function useSuppressionGroupee({ actif, pluriel, rows, total, recherche, apresSuppression, aJour = true }) {
  const t = useT();
  const [selection, setSelection] = useState(new Set());
  const [enCours, setEnCours] = useState(false);

  // Un autre filtre, une autre liste : la sélection n'a plus de sens.
  useEffect(() => { setSelection(new Set()); }, [recherche]);

  const basculer = (id) => setSelection((prev) => {
    const s = new Set(prev);
    if (s.has(id)) s.delete(id); else s.add(id);
    return s;
  });
  const pageEntiere = rows.length > 0 && rows.every((r) => selection.has(r.id));
  const basculerPage = () => {
    if (pageEntiere) setSelection(new Set());
    else setSelection((prev) => { const s = new Set(prev); rows.forEach((r) => s.add(r.id)); return s; });
  };

  const supprimer = async (corps) => {
    setEnCours(true);
    try {
      const r = await api.delete(`/${pluriel}/bulk`, { data: corps });
      setSelection(new Set());
      if (r.data?.message) toast.success(r.data.message);
      apresSuppression?.();
    } catch (err) {
      await dialog.confirm({
        title: t('specimenList.deleteErrorTitle'),
        message: err.response?.data?.error ?? t('specimenList.genericError'),
        variant: 'warning',
        confirmLabel: t('specimenList.ok'),
        cancelLabel: null,
      });
    } finally {
      setEnCours(false);
    }
  };

  const supprimerSelection = async () => {
    const n = selection.size;
    const ok = await dialog.confirm({
      title: interpolate(t('specimenList.confirmDeleteN'), { n }),
      message: interpolate(t('specimenList.confirmDeleteNMsg'), { n }),
      variant: 'danger',
      confirmLabel: interpolate(t('specimenList.deleteNSpecimens'), { n }),
    });
    if (ok) await supprimer({ ids: [...selection] });
  };

  const supprimerFiltre = async () => {
    const ok = await dialog.confirm({
      title: interpolate(t('specimenList.confirmDeleteFiltered'), { n: total }),
      message: interpolate(t('specimenList.confirmDeleteFilteredMsg'), { query: recherche, n: total }),
      variant: 'danger',
      confirmLabel: interpolate(t('specimenList.deleteNSpecimens'), { n: total }),
    });
    if (ok) await supprimer({ filters: { search: recherche } });
  };

  // Colonne de cases à cocher, ajoutée en tête des colonnes de la liste.
  const colonneCase = useMemo(() => ({
    key: '__chk',
    label: '',
    width: '44px',
    headerClassName: 'w-11',
    render: (r) => (
      <div onClick={(e) => e.stopPropagation()} className="flex justify-center items-center">
        <input type="checkbox" checked={selection.has(r.id)} onChange={() => basculer(r.id)}
          className="w-4 h-4 cursor-pointer accent-primary rounded" />
      </div>
    ),
  }), [selection]);

  const avecCases = (colonnes) => (actif ? [colonneCase, ...colonnes] : colonnes);

  const barre = actif ? (
    <BarreSuppression
      t={t} rows={rows} total={total} recherche={recherche}
      selection={selection} pageEntiere={pageEntiere} enCours={enCours} pasAJour={!aJour}
      basculerPage={basculerPage} supprimerSelection={supprimerSelection} supprimerFiltre={supprimerFiltre}
    />
  ) : null;

  return { avecCases, barre };
}
