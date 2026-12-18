// Barre de recherche des listes de spécimens (2026-12-18) — moustiques, tiques,
// puces, phlébotomes, Culicoides.
//
// Elle était recopiée dans SpecimenListPage et MoustiquesPage, avec un défaut
// visible : la règle globale `input[type="text"]` d'index.css (fond, bordure)
// l'emporte en spécificité sur `bg-transparent border-none`, si bien que le
// champ dessinait un rectangle blanc DANS le cadre gris. Les utilitaires
// marqués `!` ci-dessous neutralisent cette règle et l'anneau de focus du
// plugin forms : c'est le cadre qui porte le focus, pas le champ.
//
// Ce qu'on peut chercher (backend utils/rechercheListe.js) : plusieurs mots,
// chacun devant se retrouver dans l'ID terrain, les notes, le taxon ou sa
// lignée (genre, sous-genre, complexe…), la localité ou l'ordre de mission.

import { useRef } from 'react';
import { Search, X, Loader2 } from 'lucide-react';
import { useT, interpolate } from '../lib/i18n';

/**
 * @param {string}   value      saisie courante
 * @param {Function} onChange   (texte) => void
 * @param {number}   total      nombre de résultats de la dernière réponse
 * @param {boolean}  enCours    une recherche est en attente (saisie non encore
 *   appliquée, ou requête en vol) : le compteur s'efface au profit d'un
 *   indicateur, pour ne pas afficher le total de la recherche PRÉCÉDENTE
 */
export default function SpecimenSearchBar({ value, onChange, total, enCours = false }) {
  const t   = useT();
  const ref = useRef(null);

  const effacer = () => {
    onChange('');
    ref.current?.focus();
  };

  return (
    <div className="flex items-center gap-3">
      <label
        className="flex items-center gap-2.5 flex-1 min-w-0 h-10 border border-border-strong rounded-xl px-3.5 bg-surface-2 cursor-text transition-colors hover:border-fg-subtle focus-within:bg-surface focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15"
      >
        {enCours
          ? <Loader2 size={15} className="text-primary flex-shrink-0 animate-spin" aria-hidden="true" />
          : <Search size={15} className="text-fg-subtle flex-shrink-0" aria-hidden="true" />}
        <input
          ref={ref}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.preventDefault(); effacer(); } }}
          placeholder={t('specimenList.searchPlaceholder')}
          aria-label={t('specimenList.searchPlaceholder')}
          title={t('specimenList.searchHint')}
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 h-full text-sm !bg-transparent !border-0 !p-0 !shadow-none !outline-none focus:!ring-0 text-fg placeholder-fg-subtle [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value && (
          <button
            type="button"
            onClick={effacer}
            aria-label={t('specimenList.searchClear')}
            title={t('specimenList.searchClear')}
            className="flex-shrink-0 -mr-1 p-1 rounded-md text-fg-subtle hover:text-fg hover:bg-surface-3 transition-colors"
          >
            <X size={14} />
          </button>
        )}
      </label>
      <span className="text-xs text-fg-subtle whitespace-nowrap font-medium tabular-nums min-w-[5.5rem] text-right" aria-live="polite">
        {enCours
          ? t('specimenList.searching')
          : interpolate(t('specimenList.resultsCount'), { n: total.toLocaleString(t('common.locale')) })}
      </span>
    </div>
  );
}
