// Menu d'export de l'Exploration (2026-12-08) : l'export standard, puis les
// formats propres à un projet (VectorGrid…), décrits côté serveur dans
// backend/src/exports/formats/. Le menu ne connaît aucun format en dur : il
// affiche ce que renvoie GET /recherche/formats-export.
//
// Si le filtre projet désigne un projet associé à un format, ce format est
// remonté en tête et marqué « recommandé ».

import { useEffect, useRef, useState } from 'react';
import { Download, ChevronDown, Check } from 'lucide-react';
import api from '../api/axios';
import { Button } from './ui';
import { useT, interpolate } from '../lib/i18n';

function Entree({ titre, description, badge, accent, onClick }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="w-full text-left px-3 py-2 rounded-lg hover:bg-surface-2 transition-colors flex items-start gap-2"
    >
      <span className="mt-0.5 w-3.5 shrink-0">{accent && <Check size={14} className="text-primary" />}</span>
      <span className="flex flex-col gap-0.5 min-w-0">
        <span className="text-sm font-medium text-fg flex items-center gap-1.5 flex-wrap">
          {titre}
          {badge}
        </span>
        <span className="text-xs text-fg-subtle">{description}</span>
      </span>
    </button>
  );
}

export default function ExportMenu({ disabled, codeProjet, typeLabel, onExport }) {
  const t = useT();
  const [ouvert, setOuvert] = useState(false);
  const [formats, setFormats] = useState([]);
  const [enCours, setEnCours] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    api.get('/recherche/formats-export')
      .then((r) => setFormats(r.data.formats || []))
      .catch(() => setFormats([]));
  }, []);

  // Fermeture au clic extérieur et à Échap.
  useEffect(() => {
    if (!ouvert) return undefined;
    const clic = (e) => { if (ref.current && !ref.current.contains(e.target)) setOuvert(false); };
    const touche = (e) => { if (e.key === 'Escape') setOuvert(false); };
    document.addEventListener('mousedown', clic);
    document.addEventListener('keydown', touche);
    return () => {
      document.removeEventListener('mousedown', clic);
      document.removeEventListener('keydown', touche);
    };
  }, [ouvert]);

  const recommande = (f) => Boolean(codeProjet)
    && f.projets.some((p) => p.toUpperCase() === codeProjet.toUpperCase());
  const tries = [...formats].sort((a, b) => Number(recommande(b)) - Number(recommande(a)));

  const lancer = async (code) => {
    setOuvert(false);
    setEnCours(code);
    try {
      await onExport(code);
    } finally {
      setEnCours(null);
    }
  };


  return (
    <div className="relative" ref={ref}>
      <Button
        variant="secondary" size="sm" icon={Download}
        disabled={disabled || enCours !== null}
        onClick={() => setOuvert((o) => !o)}
        aria-haspopup="menu" aria-expanded={ouvert}
      >
        {enCours ? t('specimenList.exporting') : t('recherchePage.exportExcel')}
        <ChevronDown size={13} className="ml-1 -mr-0.5" />
      </Button>

      {ouvert && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 z-30 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface shadow-lg p-1.5"
        >
          <Entree
            onClick={() => lancer('standard')}
            titre={t('recherchePage.exportStandard')}
            description={t('recherchePage.exportStandardDesc')}
          />
          {tries.length > 0 && (
            <>
              <p className="px-3 pt-2.5 pb-1 text-2xs font-semibold uppercase tracking-wide text-fg-subtle border-t border-border mt-1.5">
                {t('recherchePage.exportFormatsProjet')}
              </p>
              {tries.map((f) => (
                <Entree
                  key={f.code}
                  onClick={() => lancer(f.code)}
                  titre={f.libelle}
                  accent={recommande(f)}
                  description={[
                    f.description,
                    interpolate(t('recherchePage.exportTypesFormat'), {
                      types: f.types.map((ty) => typeLabel[ty] ?? ty).join(', '),
                    }),
                    recommande(f) ? t('recherchePage.exportRecommande') : null,
                  ].filter(Boolean).join(' · ')}
                  badge={f.provisoire && (
                    <span className="text-2xs px-1.5 py-0.5 rounded-md bg-warning-bg text-warning font-medium">
                      {t('recherchePage.exportProvisoire')}
                    </span>
                  )}
                />
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
