// Page d'import de données spécimens depuis un fichier Excel au format IPM.
// Flux en 3 phases : sélection → rapport de validation → résultat d'import

import { useState, useRef } from 'react';
import {
  Upload, FileSpreadsheet, CheckCircle2, XCircle, AlertTriangle,
  ChevronDown, ChevronRight, Info, Clock, PlusCircle, Download,
  Search, ArrowLeft, ShieldCheck, Ban,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../api/axios';
import { Card, PageHeader, Badge, Spinner } from '../../components/ui';
import SpecimenIcon from '../../components/SpecimenIcon';
import { useT, interpolate } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import HistoriqueImports from './HistoriqueImports';

const TEMPLATE_ENDPOINTS = {
  moustique: '/import/template/moustiques',
  tique:     '/import/template/tiques',
  puce:      '/import/template/puces',
};

// Doit rester aligné sur MAX_FICHIER_OCTETS (backend/src/utils/excelGuards.js).
// Contrôlé aussi côté client pour éviter de faire téléverser 200 Mo à un poste
// de terrain avant de lui répondre « trop volumineux » : la connexion vers le
// NAS est le maillon lent.
const MAX_FICHIER_MO = 25;

async function downloadTemplate(type) {
  const endpoint = TEMPLATE_ENDPOINTS[type];
  if (!endpoint) return;
  const res  = await api.get(endpoint, { responseType: 'blob' });
  const url  = URL.createObjectURL(res.data);
  const link = document.createElement('a');
  link.href     = url;
  link.download = `template_import_${type}s.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Révoquer immédiatement peut annuler le téléchargement sur certains
  // navigateurs (l'URL disparaît avant que la sauvegarde ne démarre).
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Contrôles applicables sans lire le fichier. Ils doublent volontairement les
 * gardes du backend : celui-ci reste l'autorité, mais l'utilisateur mérite un
 * refus immédiat plutôt qu'après plusieurs minutes de téléversement.
 * @returns {string|null} clé i18n du refus, ou null si le fichier est recevable
 */
function refuserFichier(file) {
  if (!file) return null;
  if (!file.name.toLowerCase().endsWith('.xlsx')) return 'fileWrongType';
  if (file.size === 0) return 'fileEmpty';
  if (file.size > MAX_FICHIER_MO * 1024 * 1024) return 'fileTooLarge';
  return null;
}

const getTypes = (t) => [
  { key: 'moustique', label: t('importPage.typeMoustiques'), validateEndpoint: '/import/moustiques/validate', importEndpoint: '/import/moustiques', toFixEndpoint: '/import/moustiques/lignes-a-corriger', available: true },
  { key: 'tique',     label: t('importPage.typeTiques'),     validateEndpoint: '/import/tiques/validate', importEndpoint: '/import/tiques', toFixEndpoint: '/import/tiques/lignes-a-corriger', available: true },
  // Puces (2026-12-09) : fiches de capture des rongeurs, un lot de puces par porteur.
  { key: 'puce',      label: t('importPage.typePuces'),      validateEndpoint: '/import/puces/validate', importEndpoint: '/import/puces', toFixEndpoint: '/import/puces/lignes-a-corriger', available: true },
];

function formulaire(file) {
  const fd = new FormData();
  fd.append('file', file);
  return fd;
}

// Une réponse d'erreur demandée en `blob` arrive… en Blob : il faut la relire
// pour en extraire le message JSON du backend.
async function messageErreurBlob(err) {
  const data = err.response?.data;
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text())?.error ?? null; } catch { return null; }
  }
  return data?.error ?? null;
}

/** Propose un Blob au téléchargement sous le nom donné. */
function enregistrerBlob(blob, nom) {
  const url  = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href     = url;
  link.download = nom;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** Fichier joint en base64 au résultat d'import → Blob .xlsx. */
function base64VersBlob(base64) {
  const binaire = atob(base64);
  const octets  = new Uint8Array(binaire.length);
  for (let i = 0; i < binaire.length; i++) octets[i] = binaire.charCodeAt(i);
  return new Blob([octets], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** Encadré « N ligne(s) refusée(s) à corriger » + bouton de téléchargement. */
function PanneauACorriger({ n, hint, onDownload, busy = false, disabled = false }) {
  const t = useT();
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 my-4 rounded-xl border border-danger/25 bg-danger/5">
      <div className="w-10 h-10 rounded-lg bg-danger/10 flex items-center justify-center flex-shrink-0">
        <FileSpreadsheet size={20} className="text-danger" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-fg">{interpolate(t('importPage.toFixTitle'), { n })}</p>
        <p className="text-xs text-fg-muted mt-0.5">{hint}</p>
      </div>
      <button type="button" onClick={onDownload} disabled={busy || disabled}
        className="btn-secondary text-sm flex items-center gap-2 flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed">
        {busy ? <Spinner size={14} /> : <Download size={14} />}
        {t('importPage.toFixBtn')}
      </button>
    </div>
  );
}

const getCodeLabels = (t) => ({
  DOUBLON:                  t('importPage.codeDoublon'),
  TAXONOMIE_INTROUVABLE:    t('importPage.codeTaxoIntrouvable'),
  LOCALITE_INTROUVABLE:     t('importPage.codeLocaliteIntrouvable'),
  NOMBRE_INVALIDE:          t('importPage.codeNombreInvalide'),
  POSITION_OCCUPEE:         t('importPage.codePositionOccupee'),
  MISSION_MANQUANTE:        t('importPage.codeMissionManquante'),
  VALEUR_TRONQUEE:          t('importPage.codeValeurTronquee'),
  RAPPORT_TRONQUE:          t('importPage.codeRapportTronque'),
  PROJET_CREE:              t('importPage.codeProjetCree'),
  MISSION_CREEE:            t('importPage.codeMissionCreee'),
  LOCALITE_CREEE:           t('importPage.codeLocaliteCreee'),
  LOCALITE_MATCHEE_GPS:     t('importPage.codeLocaliteMatcheeGps'),
  METHODE_CREEE:            t('importPage.codeMethodeCreee'),
  METHODE_MATCHEE_FUZZY:    t('importPage.codeMethodeMatcheeFuzzy'),
  TYPE_METHODE_INTROUVABLE: t('importPage.codeTypeMethodeIntrouvable'),
  ACCES_REFUSE:             t('importPage.codeAccesRefuse'),
  PARITE_INVALIDE:          t('importPage.codePariteInvalide'),
  DATE_MANQUANTE:           t('importPage.codeDateManquante'),
  FICHIER_DEJA_IMPORTE:     t('importPage.codeFichierDejaImporte'),
  TUBE_HORS_PROTOCOLE:      t('importPage.codeTubeHorsProtocole'),
  REPERES_PIEGES:           t('importPage.codeReperesPieges'),
  PIEGE_POSITION_DIVERGENTE:    t('importPage.codePiegePositionDivergente'),
  PIEGE_POSITION_DANS_CATCH_ID: t('importPage.codePiegePositionDansCatchId'),
  PIEGE_TYPE_DIVERGENT:         t('importPage.codePiegeTypeDivergent'),
  TRANCHE_HORAIRE_INVALIDE: t('importPage.codeTrancheHoraireInvalide'),
  POSITION_PIEGE_INVALIDE:  t('importPage.codePositionPiegeInvalide'),
  PARITE_HORS_FEMELLE:      t('importPage.codePariteHorsFemelle'),
  ERREUR_LIGNE:             t('importPage.codeErreurLigne'),
  TEMOIN_H12:               t('importPage.codeTemoinH12'),
  PUITS_TEMOIN:             t('importPage.codePuitsTemoin'),
  TAXO_NIVEAU_GENRE:        t('importPage.codeTaxoNiveauGenre'),
  TAXO_ESPECE_NON_DETERMINEE: t('importPage.codeTaxoEspeceNonDeterminee'),
  TAXO_RATTACHE_COMPLEXE:   t('importPage.codeTaxoRattacheComplexe'),
  TAXO_COMPLEXE_INCONNU:    t('importPage.codeTaxoComplexeInconnu'),
  TAXO_SOURCES_DIVERGENTES: t('importPage.codeTaxoSourcesDivergentes'),
  SPLIT_PLAQUE:             t('importPage.codeSplitPlaque'),
  POSITION_INSUFFISANTE:    t('importPage.codePositionInsuffisante'),
});

// ── Composants utilitaires ───────────────────────────────────────

function DropZone({ onFile, disabled }) {
  const t = useT();
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  // Le refus (mauvais format, fichier vide ou trop gros) remonte à la page, qui
  // l'affiche : un `.xlsx` silencieusement ignoré au drop laissait l'utilisateur
  // devant une zone de dépôt qui « ne réagit pas ».
  const handleDrop = (e) => {
    e.preventDefault();
    setDrag(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFile(file);
  };

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={handleDrop}
      onClick={() => !disabled && inputRef.current?.click()}
      className={`
        relative border-2 border-dashed rounded-2xl p-10 text-center transition-all cursor-pointer
        ${drag ? 'border-primary bg-primary/5 scale-[1.01]' : 'border-border-strong hover:border-primary/50 hover:bg-surface-2'}
        ${disabled ? 'opacity-50 cursor-not-allowed' : ''}
      `}
    >
      <input ref={inputRef} type="file" accept=".xlsx" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) { onFile(f); e.target.value = ''; } }} />
      <Upload size={36} className={`mx-auto mb-3 ${drag ? 'text-primary' : 'text-fg-subtle'}`} />
      <p className="text-sm font-semibold text-fg">{t('importPage.dropZoneTitle')}</p>
      <p className="text-xs text-fg-muted mt-1">{t('importPage.dropZoneOrPrefix')} <span className="text-primary underline">{t('importPage.dropZoneBrowse')}</span></p>
      <p className="text-2xs text-fg-subtle mt-2">{t('importPage.dropZoneFormat')}</p>
    </div>
  );
}

// ── Tableau de logs filtrable ────────────────────────────────────
const getTabFilters = (t) => [
  { key: 'erreur',        label: t('importPage.tabErreurs'),        tone: 'danger'  },
  { key: 'avertissement', label: t('importPage.tabAvertissements'), tone: 'warning' },
  { key: 'info',          label: t('importPage.tabInfos'),          tone: 'success' },
  { key: 'all',           label: t('importPage.tabTout'),           tone: 'default' },
];

const NIVEAU_STYLE = {
  erreur:        'text-danger',
  avertissement: 'text-warning',
  info:          'text-success',
};

// Plafond d'affichage une fois le tableau déplié. Le backend borne déjà le
// rapport à 2000 messages, mais rendre 2000 lignes de tableau d'un coup fige
// l'onglet plusieurs secondes sur un poste modeste — et personne ne lit 2000
// lignes : on corrige les premières erreurs puis on relance.
const MAX_LIGNES_AFFICHEES = 300;

function LogTable({ logs, defaultTab = 'erreur' }) {
  const t = useT();
  const codeLabels = getCodeLabels(t);
  const tabFilters = getTabFilters(t);
  const [tab, setTab]           = useState(defaultTab);
  const [expanded, setExpanded] = useState(false);

  if (!logs?.length) return null;

  const filtered = tab === 'all' ? logs : logs.filter(l => l.niveau === tab);
  const preview  = expanded ? filtered.slice(0, MAX_LIGNES_AFFICHEES) : filtered.slice(0, 8);
  const plafonne = expanded && filtered.length > MAX_LIGNES_AFFICHEES;
  const countByNiveau = (n) => logs.filter(l => l.niveau === n).length;

  return (
    <div className="mt-4">
      <div className="flex items-center gap-1 mb-3">
        {tabFilters.map(tf => {
          const count = tf.key === 'all' ? logs.length : countByNiveau(tf.key);
          if (count === 0 && tf.key !== 'all') return null;
          return (
            <button key={tf.key} type="button"
              onClick={() => { setTab(tf.key); setExpanded(false); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tab === tf.key
                  ? 'bg-surface-3 text-fg shadow-sm'
                  : 'text-fg-muted hover:text-fg hover:bg-surface-2'
              }`}
            >
              {tf.label}
              <span className={`px-1.5 py-0.5 rounded-md text-2xs font-bold ${
                tf.key === 'erreur'        ? 'bg-danger/10 text-danger' :
                tf.key === 'avertissement' ? 'bg-warning/10 text-warning' :
                tf.key === 'info'          ? 'bg-success/10 text-success' :
                'bg-surface-3 text-fg-muted'
              }`}>{count}</span>
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <p className="text-xs text-fg-subtle text-center py-3">{t('importPage.noItemsInCategory')}</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-xs">
              <thead className="bg-surface-2 border-b border-border">
                <tr>
                  {[t('importPage.colLigne'), t('importPage.colIdTerrain'), t('importPage.colType'), t('importPage.colDetail')].map(h => (
                    <th key={h} className="text-left px-3 py-2 font-semibold text-fg-muted">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {preview.map((e, i) => (
                  <tr key={i} className="hover:bg-surface-2">
                    <td className="px-3 py-2 font-mono text-fg-subtle whitespace-nowrap">
                      {e.ligne > 0 ? `#${e.ligne}` : '—'}
                    </td>
                    <td className={`px-3 py-2 font-mono whitespace-nowrap ${NIVEAU_STYLE[e.niveau] ?? 'text-fg-muted'}`}>
                      {e.idTerrain ?? '—'}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-fg-subtle">
                      {codeLabels[e.code] ?? e.code}
                    </td>
                    <td className="px-3 py-2 text-fg-muted">{e.raison}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {plafonne && (
            <p className="text-xs text-fg-subtle italic mt-2">
              {interpolate(t('importPage.logsDisplayCap'), { n: MAX_LIGNES_AFFICHEES })}
            </p>
          )}

          {filtered.length > 8 && (
            <button type="button" onClick={() => setExpanded(!expanded)}
              className="flex items-center gap-1.5 text-xs text-fg-muted hover:text-fg mt-2">
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {expanded ? t('importPage.hideBtn') : interpolate(t('importPage.seeMoreEntries'), { n: filtered.length - 8 })}
            </button>
          )}
        </>
      )}
    </div>
  );
}

// Le backend borne le rapport détaillé (cf. MAX_LOGS) et annonce ici combien de
// messages n'ont pas été transmis. Sans cette mention, l'utilisateur croirait
// avoir la liste complète des erreurs et relancerait un import encore fautif.
function TruncationNotice({ n }) {
  const t = useT();
  if (!n) return null;
  return (
    <div className="flex items-start gap-2 p-3 mt-3 bg-warning/8 border border-warning/20 rounded-xl">
      <AlertTriangle size={14} className="text-warning flex-shrink-0 mt-0.5" />
      <p className="text-xs text-warning">{interpolate(t('importPage.logsTruncatedNotice'), { n })}</p>
    </div>
  );
}

// ── Phase 1 — Sélection du fichier ──────────────────────────────

function PhaseSelect({ file, setFile, onAnalyse, loading, progression, error, type, reset }) {
  const t = useT();
  return (
    <>
      <div className="space-y-4">
        <DropZone onFile={setFile} disabled={loading} />

        {file && (
          <Card padding="sm" className="flex items-center gap-3">
            <FileSpreadsheet size={20} className="text-success flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-fg truncate">{file.name}</p>
              <p className="text-xs text-fg-subtle">{(file.size / 1024).toFixed(0)} Ko</p>
            </div>
            <button onClick={reset} className="p-1 text-fg-subtle hover:text-danger rounded-lg">
              <XCircle size={16} />
            </button>
          </Card>
        )}

        {error && (
          <div className="p-4 bg-danger/10 border border-danger/20 rounded-2xl text-sm text-danger">
            {error}
          </div>
        )}

        <button
          onClick={onAnalyse}
          disabled={!file || loading || !type.available}
          className="btn-primary w-full justify-center py-3 text-base disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading
            ? <><Spinner size={16} /> {t('importPage.analyzingLabel')}</>
            : <><Search size={16} /> {t('importPage.analyzeFileBtn')}</>
          }
        </button>

        {loading && (
          <Card padding="sm">
            <Progression progression={progression} labelTraitement={t('importPage.verifyingData')} />
          </Card>
        )}
      </div>
    </>
  );
}

// ── Progression d'un envoi ───────────────────────────────────────
// Deux temps : l'ENVOI du fichier, mesurable (pourcentage), puis le
// TRAITEMENT côté serveur, qui ne l'est pas — d'où une barre animée sans
// pourcentage. Sur une connexion lente (terrain, VPN), c'est l'envoi qui
// dure : sans cette barre, rien ne distinguait une attente d'un blocage.
function Progression({ progression, labelTraitement }) {
  const t = useT();
  const envoi = progression?.etape === 'envoi';
  const pct   = envoi ? (progression.pct ?? 0) : 100;
  return (
    <div className="py-2" role="status" aria-live="polite">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="flex items-center gap-2 text-fg-muted">
          <Spinner size={13} />
          {envoi ? t('importPage.uploadingLabel') : labelTraitement}
        </span>
        {envoi && <span className="font-mono text-fg-subtle">{pct} %</span>}
      </div>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
        <div
          className={`h-full rounded-full bg-primary transition-all duration-300 ${envoi ? '' : 'animate-pulse'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

// ── Mapping des colonnes ────────────────────────────────────────
// Affiché en tête du rapport : montre ce que l'import a compris de la ligne
// d'en-tête AVANT de parcourir les lignes. Sans ça, une colonne mal nommée ne
// se manifeste que par une avalanche d'avertissements ligne par ligne, sans
// que la cause (l'en-tête) soit jamais visible.
function ColumnMapping({ colonnes }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!colonnes) return null;

  const { reconnues = [], ignorees = [] } = colonnes;
  if (reconnues.length === 0 && ignorees.length === 0) return null;

  return (
    <div className="mb-4 border border-border rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between px-3 py-2 bg-surface-2 hover:bg-surface-3 transition-colors text-left"
      >
        <span className="text-xs font-semibold text-fg-muted">
          {t('importPage.columnMappingTitle')}
        </span>
        <span className="flex items-center gap-2">
          <span className="text-2xs px-1.5 py-0.5 rounded bg-success/10 text-success font-semibold">
            {interpolate(t('importPage.columnsRecognized'), { n: reconnues.length })}
          </span>
          {ignorees.length > 0 && (
            <span className="text-2xs px-1.5 py-0.5 rounded bg-warning/10 text-warning font-semibold">
              {interpolate(t('importPage.columnsIgnored'), { n: ignorees.length })}
            </span>
          )}
          <ChevronDown size={14} className={`text-fg-subtle transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="p-3 space-y-3 bg-surface">
          {reconnues.length > 0 && (
            <div>
              <p className="text-2xs font-semibold text-fg-subtle uppercase tracking-wide mb-1.5">
                {t('importPage.columnsRecognizedLabel')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {reconnues.map(({ source, cible }) => (
                  <span key={source} className="text-2xs font-mono px-1.5 py-0.5 rounded bg-success/8 text-success">
                    {source}{source !== cible && <span className="text-fg-subtle"> → {cible}</span>}
                  </span>
                ))}
              </div>
            </div>
          )}
          {ignorees.length > 0 && (
            <div>
              <p className="text-2xs font-semibold text-fg-subtle uppercase tracking-wide mb-1.5">
                {t('importPage.columnsIgnoredLabel')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {ignorees.map((c, i) => (
                  <span key={`${c}-${i}`} className="text-2xs font-mono px-1.5 py-0.5 rounded bg-surface-3 text-fg-subtle">
                    {c}
                  </span>
                ))}
              </div>
              <p className="text-2xs text-fg-subtle mt-1.5 italic">{t('importPage.columnsIgnoredHint')}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Phase 2 — Rapport de validation ─────────────────────────────

function PhaseReport({ report, file, onBack, onConfirm, loading, progression, error, onDownloadToFix, downloading }) {
  const t = useT();
  const codeLabels = getCodeLabels(t);
  const hasErrors   = report.erreurs > 0;
  const allInvalid  = report.valid === 0;
  const deja        = report.dejaImporte;

  return (
    <Card padding="md">
      {/* En-tête rapport */}
      <div className="flex items-start gap-4 mb-5">
        <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${
          allInvalid ? 'bg-danger/10' : hasErrors ? 'bg-warning/10' : 'bg-success/10'
        }`}>
          {allInvalid
            ? <XCircle size={24} className="text-danger" />
            : hasErrors
              ? <AlertTriangle size={24} className="text-warning" />
              : <ShieldCheck size={24} className="text-success" />
          }
        </div>
        <div className="flex-1">
          <p className="font-bold text-fg text-base">
            {allInvalid
              ? t('importPage.noValidLineTitle')
              : hasErrors
                ? interpolate(t('importPage.validationReportTitle'), { n: report.erreurs })
                : t('importPage.fileValidTitle')
            }
          </p>
          <p className="text-xs text-fg-muted mt-1">{file?.name}</p>

          {/* Compteurs */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <span className="text-xs px-2 py-1 rounded-lg bg-surface-3 text-fg-muted font-semibold">
              {interpolate(t('importPage.totalLinesCount'), { n: report.total })}
            </span>
            <span className="text-xs px-2 py-1 rounded-lg bg-success/10 text-success font-semibold">
              {interpolate(t('importPage.validCount'), { n: report.valid })}
            </span>
            {report.erreurs > 0 && (
              <span className="text-xs px-2 py-1 rounded-lg bg-danger/10 text-danger font-semibold">
                {interpolate(t('importPage.erreurCount'), { n: report.erreurs })}
              </span>
            )}
            {report.avertissements > 0 && (
              <span className="text-xs px-2 py-1 rounded-lg bg-warning/10 text-warning font-semibold">
                {interpolate(t('importPage.avertissementCount'), { n: report.avertissements })}
              </span>
            )}
          </div>

          {/* Résumé erreurs par catégorie */}
          {report.resume && Object.keys(report.resume).length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {Object.entries(report.resume).map(([code, n]) => (
                <span key={code} className="text-2xs px-1.5 py-0.5 rounded bg-danger/8 text-danger font-mono">
                  {codeLabels[code] ?? code}: {n}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <ColumnMapping colonnes={report.colonnes} />

      {report.campagnes?.length > 0 && <Campagnes campagnes={report.campagnes} />}

      {/* Bannière avertissement si erreurs */}
      {hasErrors && !allInvalid && (
        <div className="flex items-start gap-2 p-3 mb-4 bg-warning/8 border border-warning/20 rounded-xl">
          <AlertTriangle size={14} className="text-warning flex-shrink-0 mt-0.5" />
          <p className="text-xs text-warning">
            {t('importPage.errorLinesWarningPrefix')} <strong>{report.erreurs} {t('importPage.errorLinesWord')}</strong> {t('importPage.errorLinesWarningMid')}{' '}
            <strong>{report.valid} {t('importPage.validLinesWord')}</strong> {t('importPage.errorLinesWarningSuffix')}
          </p>
        </div>
      )}

      {/* Fichier déjà importé : annoncé AVANT le clic, avec le recours */}
      {deja && (
        <div className="flex items-start gap-3 p-4 mb-4 rounded-xl border border-danger/25 bg-danger/5">
          <Ban size={18} className="text-danger flex-shrink-0 mt-0.5" />
          <div className="text-xs text-fg-muted space-y-1">
            <p className="text-sm font-semibold text-fg">{t('importPage.alreadyImportedTitle')}</p>
            <p>
              {interpolate(t('importPage.alreadyImportedDetail'), {
                date:    new Date(deja.date).toLocaleDateString(),
                par:     deja.par,
                n:       deja.importes ?? '?',
                mission: deja.ordreMission ?? '?',
              })}
            </p>
            <p>{report.peutForcer ? t('importPage.alreadyImportedForceHint') : t('importPage.alreadyImportedNoRight')}</p>
          </div>
        </div>
      )}

      {/* Lignes refusées → fichier Excel à corriger puis réimporter */}
      {report.lignesACorriger > 0 && (
        <PanneauACorriger
          n={report.lignesACorriger}
          hint={t('importPage.toFixHint')}
          onDownload={onDownloadToFix}
          busy={downloading}
          disabled={loading}
        />
      )}

      {/* Logs détaillés */}
      <LogTable logs={report.logs} defaultTab={report.erreurs > 0 ? 'erreur' : 'avertissement'} />
      <TruncationNotice n={report.logsTronques} />

      {error && (
        <div className="mt-4 p-3 bg-danger/10 border border-danger/20 rounded-xl text-sm text-danger">
          {error}
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-3 mt-5 pt-4 border-t border-border">
        <button onClick={onBack} disabled={loading}
          className="btn-secondary text-sm flex items-center gap-2">
          <ArrowLeft size={14} /> {t('importPage.modifyFileBtn')}
        </button>

        {!allInvalid && !deja && (
          <button onClick={() => onConfirm(false)} disabled={loading}
            className="btn-primary text-sm flex items-center gap-2">
            {loading
              ? <><Spinner size={14} /> {t('importPage.importingLabel')}</>
              : <><Upload size={14} /> {interpolate(t('importPage.confirmImportBtn'), { n: report.valid, s: report.valid > 1 ? 's' : '' })}</>
            }
          </button>
        )}

        {/* Déjà importé : seul un superviseur/admin peut passer outre. Le
            serveur refait ce contrôle — ce bouton n'est qu'un confort. */}
        {deja && report.peutForcer && (
          <button onClick={() => onConfirm(true)} disabled={loading}
            className="btn-secondary text-sm flex items-center gap-2 border-danger/40 text-danger">
            {loading
              ? <><Spinner size={14} /> {t('importPage.importingLabel')}</>
              : <><Upload size={14} /> {t('importPage.forceImportBtn')}</>
            }
          </button>
        )}
      </div>

      {loading && (
        <div className="mt-3">
          <Progression progression={progression} labelTraitement={t('importPage.importingHint')} />
        </div>
      )}
    </Card>
  );
}

// ── Phase 3 — Résultat d'import ──────────────────────────────────

// Liste vers laquelle renvoyer après l'import, selon le type importé.
const LISTE_APRES_IMPORT = { moustique: '/specimens/moustiques', tique: '/specimens/tiques', puce: '/hotes' };

function PhaseResult({ result, reset, activeType }) {
  const t = useT();
  const codeLabels = getCodeLabels(t);
  const allLogs = result?.logs
    ?? result?.errors?.map(e => ({ ...e, niveau: 'erreur', code: 'ERREUR', raison: e.raison }))
    ?? [];

  const nbCrees = (result?.crees?.projets?.length ?? 0)
    + (result?.crees?.missions?.length ?? 0)
    + (result?.crees?.localites?.length ?? 0);

  return (
    <Card padding="md">
      <div className="flex items-start gap-4 mb-4">
        <div className={`w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0 ${result.skipped === 0 ? 'bg-success/10' : 'bg-warning/10'}`}>
          {result.skipped === 0
            ? <CheckCircle2 size={24} className="text-success" />
            : <AlertTriangle size={24} className="text-warning" />
          }
        </div>
        <div className="flex-1">
          <p className="font-bold text-fg">{result.message}</p>
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <span className="text-xs px-2 py-1 rounded-lg bg-success/10 text-success font-semibold">
              {interpolate(t('importPage.importedCount'), { n: result.imported })}
            </span>
            {result.skipped > 0 && (
              <span className="text-xs px-2 py-1 rounded-lg bg-danger/10 text-danger font-semibold">
                {interpolate(t('importPage.skippedCount'), { n: result.skipped })}
              </span>
            )}
            <span className="text-xs text-fg-subtle">{interpolate(t('importPage.totalLinesShort'), { n: result.total })}</span>
            {result.dureeSec && (
              <span className="flex items-center gap-1 text-xs text-fg-subtle">
                <Clock size={11} /> {result.dureeSec}s
              </span>
            )}
          </div>

          {nbCrees > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {result.crees?.projets?.map((p, i) => (
                <span key={i} className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.projetCreated'), { nom: p.nom })}
                </span>
              ))}
              {result.crees?.missions?.map((m, i) => (
                <span key={i} className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.missionCreated'), { nom: m.ordreMission })}
                </span>
              ))}
              {(result.crees?.localites?.length ?? 0) > 12 ? (
                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.localitesCreatedCount'), { n: result.crees.localites.length })}
                </span>
              ) : result.crees?.localites?.map((l, i) => (
                <span key={i} className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.localiteCreated'), { nom: l.nom })}
                </span>
              ))}
              {result.crees?.hotes > 0 && (
                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.hotesCreatedCount'), { n: result.crees.hotes })}
                </span>
              )}
              {result.crees?.lotsPuces > 0 && (
                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.lotsPucesCreatedCount'), { n: result.crees.lotsPuces, puces: result.crees.puces })}
                </span>
              )}
              {result.crees?.boites > 0 && (
                <span className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-info/10 text-info font-medium">
                  <PlusCircle size={10} /> {interpolate(t('importPage.boitesCreatedCount'), { n: result.crees.boites })}
                </span>
              )}
            </div>
          )}

          {result.resume && Object.keys(result.resume).length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {Object.entries(result.resume).map(([code, n]) => (
                <span key={code} className="text-2xs px-1.5 py-0.5 rounded bg-danger/8 text-danger font-mono">
                  {codeLabels[code] ?? code}: {n}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <ColumnMapping colonnes={result.colonnes} />

      <LogTable logs={allLogs} />
      <TruncationNotice n={result.logsTronques} />

      {/* Lignes refusées par l'import → fichier à corriger, produit par
          l'import lui-même (une nouvelle analyse verrait les lignes qui
          viennent d'entrer comme doublons). */}
      {result.fichierACorriger && (
        <PanneauACorriger
          n={result.fichierACorriger.lignes}
          hint={t('importPage.toFixAfterImportHint')}
          onDownload={() => enregistrerBlob(
            base64VersBlob(result.fichierACorriger.base64),
            result.fichierACorriger.nom,
          )}
        />
      )}

      <div className="flex gap-2 mt-4 pt-4 border-t border-border">
        <button onClick={reset} className="btn-secondary text-sm">{t('importPage.importAnotherFile')}</button>
        {/* <Link> et non <a> : un href rechargeait toute l'application et
            faisait disparaître le rapport d'import sans retour possible. */}
        <Link to={LISTE_APRES_IMPORT[activeType] ?? '/specimens/moustiques'} className="btn-primary text-sm">
          {t(activeType === 'puce' ? 'importPage.seeHotes' : 'importPage.seeSpecimens')}
        </Link>
      </div>
    </Card>
  );
}

// ── Campagnes (import des tiques) ────────────────────────────────
// Les fichiers tiques n'ont pas d'ordre de mission : l'import en crée une par
// campagne. On la montre AVANT l'import, pour qu'un découpage inattendu se
// voie à l'aperçu plutôt qu'en base.
function Campagnes({ campagnes }) {
  const t = useT();
  return (
    <div className="mb-4 rounded-xl border border-border overflow-hidden">
      <p className="px-3 py-2 bg-surface-2 text-xs font-semibold text-fg">
        {interpolate(t('importPage.campagnesTitle'), { n: campagnes.length })}
      </p>
      <ul className="divide-y divide-border">
        {campagnes.map((c) => (
          <li key={c.ordreMission} className="px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <code className="font-mono text-fg">{c.ordreMission}</code>
            <span className="text-fg-subtle">{c.debut === c.fin ? c.debut : `${c.debut} → ${c.fin}`}</span>
            <span className="text-fg-muted">
              {c.hotes !== undefined
                ? interpolate(t('importPage.campagneRongeurs'), { n: c.hotes, porteurs: c.porteurs, puces: c.puces })
                : interpolate(t('importPage.campagneTubes'), { n: c.tubes })}
            </span>
            <Badge size="xs" tone={c.existe ? 'default' : 'info'}>
              {t(c.existe ? 'importPage.campagneExiste' : 'importPage.campagneNouvelle')}
            </Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Sidebar guide ────────────────────────────────────────────────

// Ordre et contenu alignés sur TEMPLATE_COLUMNS (import.controller.js).
// `req` reflète checkRequiredHeaders et RIEN D'AUTRE : WHAT_3_WORDS et
// COLLECTION_METHOD étaient annoncées obligatoires alors que le backend ne les
// exige pas, et 7 colonnes lisibles par l'import manquaient à cette liste.
const getCols = (t) => [
  { col: 'SERIES',                champ: t('importPage.colIdTerrain'),    req: true  },
  { col: 'MISSION_ORDER_NUMBER',  champ: t('importPage.colMission'),      req: true  },
  { col: 'SCIENTIFIC_NAME',       champ: t('importPage.colTaxonomie'),    req: true  },
  { col: 'GENUS',                 champ: t('importPage.colGenre'),        req: false },
  { col: 'SPECIES',               champ: t('importPage.colEspece'),       req: false },
  { col: 'PROJET',                champ: t('importPage.colProjet'),       req: false },
  { col: 'COLLECTION_LOCATION',   champ: t('importPage.colLieu'),         req: false },
  { col: 'WHAT_3_WORDS',          champ: t('importPage.colCodeLocalite'), req: false },
  { col: 'DECIMAL_LATITUDE',      champ: t('importPage.colLatitude'),     req: false },
  { col: 'DECIMAL_LONGITUDE',     champ: t('importPage.colLongitude'),    req: false },
  { col: 'ELEVATION',             champ: t('importPage.colAltitude'),     req: false },
  { col: 'DATE_OF_COLLECTION',    champ: t('importPage.colDateCollecte'), req: false },
  { col: 'COLLECTION_METHOD',     champ: t('importPage.colMethode'),      req: false },
  { col: 'CATCH_ID',              champ: t('importPage.colCatchId'),      req: false },
  { col: 'OUTDOORS_INDOORS',      champ: t('importPage.colIntExt'),       req: false },
  { col: 'TIME_OF_COLLECTION',    champ: t('importPage.colHeure'),        req: false },
  { col: 'NUMBER',                champ: t('importPage.colNombre'),       req: false },
  { col: 'SEX',                   champ: t('importPage.colSexe'),         req: false },
  { col: 'LIFESTAGE',             champ: t('importPage.colStade'),        req: false },
  { col: 'BLOOD_MEAL',            champ: t('importPage.colRepasSang'),    req: false },
  { col: 'PARITY',                champ: t('importPage.colParite'),       req: false },
  { col: 'ORGANISM_PART',         champ: t('importPage.colOrgane'),       req: false },
  { col: 'PRESERVATIVE_SOLUTION', champ: t('importPage.colSolution'),     req: false },
  { col: 'BOX_PLATE_ID',          champ: t('importPage.colContainer'),    req: false },
  { col: 'TUBE_OR_WELL_ID',       champ: t('importPage.colPosition'),     req: false },
  { col: 'REMARKS',               champ: t('importPage.colNotes'),        req: false },
];

// Format des fichiers de suivi de l'équipe tiques ; ordre et contenu alignés
// sur TEMPLATE_COLUMNS de importTiques.controller.js, `req` sur les colonnes
// `requis` de services/importTiques.js.
const getColsTique = (t) => [
  { col: 'Projet',                   champ: t('importPage.colProjet'),       req: true  },
  { col: 'Date of collection',       champ: t('importPage.colDateCollecte'), req: true  },
  { col: 'Region · District · Commune', champ: t('importPage.colLieu'),      req: false },
  { col: 'Fokontany',                champ: t('importPage.colFokontany'),    req: true  },
  { col: 'Longitude · Latitude',     champ: t('importPage.colGps'),          req: false },
  { col: 'Altitude',                 champ: t('importPage.colAltitude'),     req: false },
  { col: 'ID host',                  champ: t('importPage.colHote'),         req: false },
  { col: 'Host species',             champ: t('importPage.colEspeceHote'),   req: false },
  { col: 'ID stock',                 champ: t('importPage.colIdTerrain'),    req: true  },
  { col: 'Box number',               champ: t('importPage.colContainer'),    req: false },
  { col: 'Number in stock',          champ: t('importPage.colNombre'),       req: false },
  { col: 'Tick species',             champ: t('importPage.colTaxonomie'),    req: true  },
  { col: 'Tick stage',               champ: t('importPage.colStade'),        req: false },
  { col: 'Tick sex',                 champ: t('importPage.colSexe'),         req: false },
  { col: 'Blood feeding',            champ: t('importPage.colGorgement'),    req: false },
  { col: 'Status in the collection', champ: t('importPage.colStatut'),       req: false },
  { col: 'Comment',                  champ: t('importPage.colNotes'),        req: false },
];

// Fiches de capture des rongeurs (équipe peste) ; aligné sur TEMPLATE_COLUMNS
// de importPuces.controller.js, `req` sur les colonnes `requis` du service.
const getColsPuce = (t) => [
  { col: 'ID.mamm',                     champ: t('importPage.colRongeur'),      req: true  },
  { col: 'Projet',                      champ: t('importPage.colProjet'),       req: true  },
  { col: 'Région · District · Commune', champ: t('importPage.colLieu'),         req: false },
  { col: 'Fokontany',                   champ: t('importPage.colFokontany'),    req: true  },
  { col: 'Hameau · Sigle.hameau',       champ: t('importPage.colHameau'),       req: false },
  { col: 'date.dissection',             champ: t('importPage.colDateCollecte'), req: true  },
  { col: 'nuité',                       champ: t('importPage.colNuit'),         req: false },
  { col: 'Methode.cap',                 champ: t('importPage.colPiege'),        req: false },
  { col: 'Endroit.piege',               champ: t('importPage.colIntExt'),       req: false },
  { col: 'Localisation.piege',          champ: t('importPage.colEmplacement'),  req: false },
  { col: 'Latitude · Longitude',        champ: t('importPage.colGps'),          req: false },
  { col: 'Hote · Sexe.rat',             champ: t('importPage.colEspeceHote'),   req: false },
  { col: 'Poids … Patte.postérieur',    champ: t('importPage.colBiometrie'),    req: false },
  { col: 'Dissection',                  champ: t('importPage.colDissection'),   req: false },
  { col: 'Nb.puces.terrain · labo',     champ: t('importPage.colNbPuces'),      req: false },
  { col: 'conserv.puces',               champ: t('importPage.colSolution'),     req: false },
  { col: 'Missionnaire',                champ: t('importPage.colMissionnaires'), req: false },
  { col: 'Observations',                champ: t('importPage.colNotes'),        req: false },
];

// Colonnes lues mais volontairement absentes de la liste : ce sont des REPLIS
// d'autres colonnes (COLLECTOR_SAMPLE_ID pour SERIES, OTHER_INFORMATIONS et
// MISC_METADATA pour REMARKS). Les afficher laisserait croire à des champs
// distincts. Un test verrouille cette liste d'exceptions.

function ColRow({ col, champ, req }) {
  return (
    <div className={`flex items-center gap-2 px-2 py-1.5 rounded-lg ${req ? 'bg-danger/5' : 'hover:bg-surface-2'} transition-colors`}>
      <code className="font-mono text-2xs text-fg-muted leading-tight flex-1 min-w-0">{col}</code>
      <span className="text-2xs text-fg-muted whitespace-nowrap shrink-0">{champ}</span>
      {req
        ? <span className="text-danger text-2xs font-bold shrink-0">✱</span>
        : <span className="w-3 shrink-0" />
      }
    </div>
  );
}

function Sidebar({ activeType }) {
  const t = useT();
  const tique = activeType === 'tique';
  const puce  = activeType === 'puce';
  const cols = tique ? getColsTique(t) : puce ? getColsPuce(t) : getCols(t);
  return (
    <aside className="space-y-3 lg:sticky lg:top-4 self-start">
      <Card padding="sm">
        <div className="flex items-center justify-between mb-3">
          <p className="text-2xs font-bold text-fg-subtle uppercase tracking-wider flex items-center gap-1.5">
            <FileSpreadsheet size={11} className="text-success" /> {t('importPage.excelColumnsTitle')}
          </p>
          <span className="text-2xs text-danger font-semibold flex items-center gap-0.5">
            <span className="font-bold">✱</span> {t('importPage.requiredLabel')}
          </span>
        </div>

        <div className="space-y-0.5">
          {cols.map((c) => <ColRow key={c.col} {...c} />)}
        </div>

        {TEMPLATE_ENDPOINTS[activeType] && (
          <button
            type="button"
            // Sans ce catch, un échec réseau produisait un rejet de promesse non
            // géré : le bouton ne réagissait pas et rien n'était signalé.
            onClick={() => {
              downloadTemplate(activeType)
                .catch(() => toast.error(t('importPage.templateDownloadError')));
            }}
            className="mt-3 w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl
                       border border-primary/30 bg-primary/5 text-primary text-xs font-semibold
                       hover:bg-primary/10 transition-colors"
          >
            <Download size={12} />
            {t('importPage.downloadTemplate')}
          </button>
        )}
      </Card>

      <Card padding="sm">
        <p className="text-2xs font-bold text-fg-subtle uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
          <Info size={11} className="text-info" /> {t('importPage.behaviorTitle')}
        </p>
        {puce ? (
          <ul className="text-[10.5px] text-fg-muted space-y-1.5 leading-relaxed">
            <li>• {t('importPage.puceBehaviorCampagne')}</li>
            <li>• {t('importPage.puceBehaviorLieu')}</li>
            <li>• {t('importPage.puceBehaviorHote')}</li>
            <li>• {t('importPage.puceBehaviorLot')}</li>
            <li>• {t('importPage.puceBehaviorPersonnel')}</li>
          </ul>
        ) : tique ? (
          <ul className="text-[10.5px] text-fg-muted space-y-1.5 leading-relaxed">
            <li>• {t('importPage.tiqueBehaviorCampagne')}</li>
            <li>• {t('importPage.tiqueBehaviorLieu')}</li>
            <li>• {t('importPage.tiqueBehaviorHote')}</li>
            <li>• {t('importPage.tiqueBehaviorNettoyage')}</li>
            <li>• {t('importPage.tiqueBehaviorCoord')}</li>
            <li>• {t('importPage.tiqueBehaviorStatut')}</li>
          </ul>
        ) : (
        <ul className="text-[10.5px] text-fg-muted space-y-1.5 leading-relaxed">
          <li>• {t('importPage.behaviorAutoCreate')} <span className="text-fg font-medium">{t('importPage.behaviorAutoCreateWord')}</span></li>
          <li>• {t('importPage.behaviorGps')}</li>
          <li>• {t('importPage.behaviorUnknownSpecies')}</li>
          <li>• {t('importPage.behaviorDuplicateId')}</li>
          <li>• {t('importPage.behaviorPositionOccupied')}</li>
          <li>• {t('importPage.behaviorIdempotentPrefix')} <span className="text-fg font-medium">{t('importPage.behaviorIdempotentWord')}</span> {t('importPage.behaviorIdempotentSuffix')}</li>
        </ul>
        )}
      </Card>
    </aside>
  );
}

// ── Page principale ──────────────────────────────────────────────
export default function ImportPage() {
  const t = useT();
  const types = getTypes(t);
  const [activeType, setActiveType] = useState('moustique');
  const [file, setFile]             = useState(null);

  // phase : 'select' | 'report' | 'done'
  const [phase, setPhase]           = useState('select');
  const [report, setReport]         = useState(null);
  const [result, setResult]         = useState(null);

  const [analyzing, setAnalyzing]   = useState(false);
  const [importing, setImporting]   = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError]           = useState(null);
  // { etape: 'envoi', pct } puis { etape: 'traitement' } — cf. <Progression>
  const [progression, setProgression] = useState(null);
  // Incrémenté après chaque import réussi : relance l'historique.
  const [versionHistorique, setVersionHistorique] = useState(0);

  const type = types.find(ty => ty.key === activeType);

  // Options axios communes à l'analyse et à l'import : suivi de l'envoi.
  // `total` peut manquer (proxy qui retire Content-Length) : on reste alors
  // à 0 % jusqu'à la fin de l'envoi plutôt que d'inventer un pourcentage.
  const suiviEnvoi = {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (e) => {
      const fini = e.total ? e.loaded >= e.total : false;
      setProgression(fini
        ? { etape: 'traitement' }
        : { etape: 'envoi', pct: e.total ? Math.round((e.loaded * 100) / e.total) : 0 });
    },
  };

  const reset = () => {
    setFile(null);
    setReport(null);
    setResult(null);
    setError(null);
    setPhase('select');
  };

  // Point d'entrée unique de la sélection de fichier (glisser-déposer ET
  // parcourir) : les contrôles de format et de taille s'appliquent aux deux.
  const choisirFichier = (f) => {
    setError(null);
    const refus = refuserFichier(f);
    if (refus) {
      setFile(null);
      setError(interpolate(t(`importPage.${refus}`), {
        size: (f.size / 1024 / 1024).toFixed(1),
        max:  MAX_FICHIER_MO,
      }));
      return;
    }
    setFile(f);
  };

  // Phase 1 → 2 : analyse du fichier
  const handleAnalyse = async () => {
    if (!file || !type.available) return;
    setAnalyzing(true);
    setError(null);
    setProgression({ etape: 'envoi', pct: 0 });

    try {
      const r = await api.post(type.validateEndpoint, formulaire(file), suiviEnvoi);
      setReport(r.data);
      setPhase('report');
    } catch (err) {
      setError(err.response?.data?.error || t('importPage.analysisErrorGeneric'));
    } finally {
      setAnalyzing(false);
      setProgression(null);
    }
  };

  // Fichier Excel des seules lignes refusées. Proposé depuis le RAPPORT, donc
  // avant l'import : analysé après, le fichier d'origine verrait ses lignes
  // valides refusées comme doublons de ce qui vient d'entrer.
  const telechargerLignesACorriger = async () => {
    if (!file || !type.toFixEndpoint) return;
    setDownloading(true);
    try {
      const r = await api.post(type.toFixEndpoint, formulaire(file), {
        headers: { 'Content-Type': 'multipart/form-data' },
        responseType: 'blob',
      });
      enregistrerBlob(r.data, `${file.name.replace(/\.xlsx$/i, '')}_a_corriger.xlsx`);
    } catch (err) {
      toast.error((await messageErreurBlob(err)) || t('importPage.toFixDownloadError'));
    } finally {
      setDownloading(false);
    }
  };

  // Phase 2 → 3 : import confirmé
  // `force` : ré-import d'un fichier déjà passé, décidé sciemment par un
  // superviseur ou un admin (le serveur le refuse aux autres et le trace).
  const handleImport = async (force = false) => {
    if (!file || !type.available) return;
    setImporting(true);
    setError(null);
    setProgression({ etape: 'envoi', pct: 0 });

    try {
      const url = force ? `${type.importEndpoint}?force=true` : type.importEndpoint;
      const r = await api.post(url, formulaire(file), suiviEnvoi);
      setResult(r.data);
      setPhase('done');
      setVersionHistorique((v) => v + 1);
    } catch (err) {
      // Importé par quelqu'un d'autre entre l'analyse et le clic : on affiche
      // l'encadré « déjà importé » plutôt qu'un message brut.
      const deja = err.response?.status === 409 ? err.response.data?.dejaImporte : null;
      if (deja) {
        setReport((r) => ({ ...r, dejaImporte: deja }));
        return;
      }
      setError(err.response?.data?.error || err.response?.data?.message || t('importPage.importErrorGeneric'));
    } finally {
      setImporting(false);
      setProgression(null);
    }
  };

  return (
    <div className="space-y-6 max-w-screen-2xl">
      <PageHeader
        icon={Upload} iconTone="info"
        title={t('importPage.pageTitle')}
        subtitle={t('importPage.pageSubtitle')}
      />

      {/* Prérequis */}
      {activeType === 'puce' ? (
      <Card padding="sm" className="border-warning/30 bg-warning/5">
        <div className="flex items-start gap-3">
          <Info size={16} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="text-xs text-fg-muted space-y-1">
            <p className="font-semibold text-fg">{t('importPage.prereqTitle')}</p>
            <ul className="list-disc ml-4 space-y-0.5">
              <li>{t('importPage.pucePrereqFormat')}</li>
              <li>{t('importPage.pucePrereqMethode')}</li>
              <li>{t('importPage.pucePrereqTaxo')}</li>
            </ul>
          </div>
        </div>
      </Card>
      ) : activeType === 'tique' ? (
      <Card padding="sm" className="border-warning/30 bg-warning/5">
        <div className="flex items-start gap-3">
          <Info size={16} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="text-xs text-fg-muted space-y-1">
            <p className="font-semibold text-fg">{t('importPage.prereqTitle')}</p>
            <ul className="list-disc ml-4 space-y-0.5">
              <li>{t('importPage.tiquePrereqFormat')}</li>
              <li>{t('importPage.tiquePrereqMethode')}</li>
              <li>{t('importPage.tiquePrereqTaxo')}</li>
            </ul>
          </div>
        </div>
      </Card>
      ) : (
      <Card padding="sm" className="border-warning/30 bg-warning/5">
        <div className="flex items-start gap-3">
          <Info size={16} className="text-warning flex-shrink-0 mt-0.5" />
          <div className="text-xs text-fg-muted space-y-1">
            <p className="font-semibold text-fg">{t('importPage.prereqTitle')}</p>
            <ul className="list-disc ml-4 space-y-0.5">
              <li><strong>{t('importPage.prereqProjet')}</strong> ({t('importPage.prereqProjetCol')} <code className="font-mono bg-surface-3 px-1 rounded">PROJET</code>)</li>
              <li><strong>{t('importPage.prereqMission')}</strong> ({t('importPage.prereqProjetCol')} <code className="font-mono bg-surface-3 px-1 rounded">MISSION_ORDER_NUMBER</code>)</li>
              <li><strong>{t('importPage.prereqLocalite')}</strong> {t('importPage.prereqLocaliteHint')} (<code className="font-mono bg-surface-3 px-1 rounded">WHAT_3_WORDS</code>) {t('importPage.prereqLocaliteHint2')}</li>
              <li><strong>{t('importPage.prereqMethode')}</strong> {t('importPage.prereqMethodeHint')} (<code className="font-mono bg-surface-3 px-1 rounded">COLLECTION_METHOD</code>) {t('importPage.prereqMethodeHint2')}</li>
              <li><strong>{t('importPage.prereqContainer')}</strong> (<code className="font-mono bg-surface-3 px-1 rounded">BOX_PLATE_ID</code>)</li>
            </ul>
          </div>
        </div>
      </Card>
      )}

      {/* Onglets type */}
      <div className="flex items-center gap-0.5 p-1 bg-surface-2 rounded-xl w-fit border border-border">
        {types.map(ty => (
          <button key={ty.key} onClick={() => { if (ty.available) { setActiveType(ty.key); reset(); } }}
            disabled={!ty.available}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
              activeType === ty.key ? 'bg-surface text-fg shadow-card' : 'text-fg-subtle hover:text-fg-muted'
            } disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            <SpecimenIcon type={ty.key} size={16} />
            {ty.label}
            {!ty.available && <Badge size="xs" tone="default">{t('importPage.soonBadge')}</Badge>}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr,280px] 2xl:grid-cols-[1fr,380px] gap-5 2xl:gap-8 items-start">
        <div className="space-y-4">
          {phase === 'select' && (
            <PhaseSelect
              file={file} setFile={choisirFichier}
              onAnalyse={handleAnalyse}
              loading={analyzing}
              progression={progression}
              error={error}
              type={type}
              activeType={activeType} setActiveType={setActiveType}
              reset={reset}
            />
          )}

          {phase === 'report' && report && (
            <PhaseReport
              report={report}
              file={file}
              onBack={() => { setPhase('select'); setError(null); }}
              onConfirm={handleImport}
              loading={importing}
              progression={progression}
              error={error}
              onDownloadToFix={telechargerLignesACorriger}
              downloading={downloading}
            />
          )}

          {phase === 'done' && result && (
            <PhaseResult result={result} reset={reset} activeType={activeType} />
          )}

          {/* Pas pendant le rapport : il pousserait vers le bas les boutons
              d'action, qui sont l'étape suivante. */}
          {phase !== 'report' && <HistoriqueImports version={versionHistorique} />}
        </div>

        <Sidebar activeType={activeType} />
      </div>
    </div>
  );
}

