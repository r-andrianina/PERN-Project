// Recherche unifiée multi-critères des spécimens (Moustiques + Tiques + Puces).
// Filtres synchronisés dans l'URL pour partage/persistance.

import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Search, ChevronDown, ChevronUp, ChevronLeft,
  Bug, Calendar, MapPin, Layers, RotateCcw, FlaskConical, PawPrint,
  TrendingUp, Hash, SlidersHorizontal,
} from 'lucide-react';
import axios from 'axios';
import api from '../../api/axios';
import { useFiltreTemporise } from '../../hooks/useFiltreTemporise';
import { usePeut } from '../../hooks/usePeut';
import { Card, Badge, Button, EmptyState, PageHeader, Select, DataTable, DatePicker } from '../../components/ui';
import { STADE_OPTIONS_MOUSTIQUE, formatStade } from '../../utils/stade';
import { GORGEMENT_OPTIONS, GORGEMENT_OPTIONS_TIQUE, formatGorgement, formatGorgementTique } from '../../utils/gorgement';
import { taxoLabel } from '../../utils/taxoLabel';
import { libellePartieCorps } from '../../utils/tique';
import { libelleEtatAbdominal } from '../../utils/phlebotome';
import { libelleStatutAbdominal } from '../../utils/culicoide';
import { useT, interpolate } from '../../lib/i18n';
import { toast } from '../../lib/toast';
import ExportMenu from '../../components/ExportMenu';

// ── Constantes UI ─────────────────────────────────────────────
const TYPE_TONE  = { moustique: 'specimen-moustique', tique: 'specimen-tique', puce: 'specimen-puce', phlebotome: 'specimen-phlebotome', culicoide: 'specimen-culicoide', autre: 'specimen-autre' };
const getTypeLabel = (t) => ({ moustique: t('specimenTypes.moustique'), tique: t('specimenTypes.tique'), puce: t('specimenTypes.puce'), phlebotome: t('specimenTypes.phlebotome'), culicoide: t('specimenTypes.culicoide'), autre: t('specimenTypes.autre') });

// Ordre et contenu de référence du filtre de type : `TYPES_VALIDES` côté
// serveur. Une liste en dur ici (elle valait 'moustique,tique,puce') rendait les
// autres spécimens introuvables même après leur ajout côté API.
const TOUS_TYPES = ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide', 'autre'];

// Libellé d'un nœud taxonomique dans le sélecteur : « [espece] Aedes aegypti ».
// Le nom passe par `taxoLabel`, qui remonte au rang `genre` — un `parent.nom`
// brut donnerait le sous-genre (« Stegomyia aegypti ») sur les 412 moustiques
// dont l'espèce est rattachée à un sous-genre.
// Filtre = le nœud ET tous ses descendants. Un genre y est donc « tout
// Culex », pas « Culex sp. » : on affiche son nom nu. Un complexe garde
// « s.l. », qui dit exactement ce qu'il couvre.
const optionTaxonomie = (tax) => ({
  value: tax.id,
  label: `[${tax.niveau}] ${(tax.niveau === 'genre' || tax.niveau === 'sous_genre' ? tax.nom : taxoLabel(tax)) || tax.nom}`,
});

const SEXE_TONE  = { M: 'info', F: 'danger', inconnu: 'default' };
const getSexeLabel = (t) => ({ M: t('sexe.M'), F: t('sexe.F'), inconnu: t('sexe.inconnu') });

// Parité binaire : nullipare / pare (cf. specimens.schema.js).
const PARITE_OPTIONS = ['Nullipare', 'Pare'];
const STADE_SUGGEST  = STADE_OPTIONS_MOUSTIQUE;

// ── Section de filtres repliable ─────────────────────────────
function FilterSection({ title, icon: Icon, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-border last:border-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="w-full flex items-center justify-between px-4 py-3 hover:bg-surface-2 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Icon size={14} className="text-fg-subtle" />
          <span className="text-xs font-semibold text-fg uppercase tracking-wider">{title}</span>
        </div>
        {open ? <ChevronUp size={14} className="text-fg-subtle" /> : <ChevronDown size={14} className="text-fg-subtle" />}
      </button>
      {open && <div className="px-4 pb-4 space-y-2.5">{children}</div>}
    </div>
  );
}

const inputCls = 'w-full px-3 py-2 text-sm rounded-lg border border-border-strong bg-surface text-fg focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary';

// Construit le label de localité : fokontany / commune / district / région
const localiteLabel = (localite) => {
  if (!localite) return '—';
  const parts = [localite.fokontany, localite.commune, localite.district, localite.region]
    .filter(Boolean);
  return parts.length ? parts.join(' / ') : localite.nom || '—';
};

// Construit le code méthode : CDC_1, BG_2, etc.
const methodeCode = (methode) => {
  if (!methode) return null;
  const code = methode.typeMethode?.code;
  if (code && methode.numero != null) return `${code}_${methode.numero}`;
  return methode.typeMethode?.nom ?? null;
};

// ── Colonnes résultats ────────────────────────────────────────
const getResultColumns = (t) => {
  const typeLabel = getTypeLabel(t);
  const sexeLabel = getSexeLabel(t);
  return [
  {
    key:          '_type',
    label:        t('specimenList.colType'),
    skeletonWidth: '55%',
    // Pour un « autre spécimen », le badge seul ne dit rien : phlébotome et
    // scorpion s'afficheraient à l'identique. Le type précis vient dessous,
    // plutôt que dans une colonne vide pour les trois autres types.
    render: (s) => (
      <div className="flex flex-col gap-0.5">
        <Badge tone={TYPE_TONE[s._type]}>{typeLabel[s._type]}</Badge>
        {s.typeSpecimen?.nom && (
          <span className="text-2xs text-fg-subtle leading-tight">{s.typeSpecimen.nom}</span>
        )}
      </div>
    ),
  },
  {
    key:          'idTerrain',
    label:        t('specimenList.colIdTerrain'),
    skeletonWidth: '65%',
    render: (s) => s.idTerrain
      ? <Badge tone="primary" size="sm" className="font-mono font-bold">{s.idTerrain}</Badge>
      : null,
  },
  // Genre et espèce en colonnes distinctes : permet de trier et regrouper par
  // genre sans redécouper un libellé concaténé. `genre`/`espece` sont calculés
  // par le backend (decomposeTaxon) — ne pas les redériver ici.
  {
    key:          'genre',
    label:        t('recherchePage.colGenre'),
    skeletonWidth: '70%',
    className:    'italic font-medium text-fg',
    render: (s) => s.genre ?? '—',
  },
  {
    key:          'espece',
    label:        t('recherchePage.colEspece'),
    skeletonWidth: '70%',
    className:    'italic text-fg-muted',
    render: (s) => s.espece ?? '—',
  },
  {
    key:           'nombre',
    label:         t('specimenList.colNb'),
    skeletonWidth: '30%',
    width:         '50px',
    className:     'text-fg-muted font-semibold',
    render: (s) => s.nombre,
  },
  {
    key:          'sexe',
    label:        t('specimenList.colSexe'),
    skeletonWidth: '50%',
    render: (s) => (
      <Badge tone={SEXE_TONE[s.sexe || 'inconnu']}>{sexeLabel[s.sexe || 'inconnu']}</Badge>
    ),
  },
  {
    key:          'stade',
    label:        t('specimenList.colStade'),
    skeletonWidth: '55%',
    hidden:       'hidden md:table-cell',
    className:    'text-xs text-fg-muted',
    render: (s) => s.stade ? formatStade(s.stade) : null,
  },
  // Gorgement (tiques) ou repas de sang (moustiques), chacun avec ses propres
  // libellés : « PG » n'existe que pour les tiques, « gravide » que pour les
  // moustiques. « Non renseigné » reste vide pour ne pas noyer le tableau.
  {
    key:          'gorgement',
    label:        t('recherchePage.colGorgement'),
    skeletonWidth: '55%',
    hidden:       'hidden md:table-cell',
    className:    'text-xs text-fg-muted',
    render: (s) => {
      if (s._type === 'tique')     return s.gorge && s.gorge !== 'NC' ? formatGorgementTique(s.gorge) : null;
      if (s._type === 'moustique') return s.repasSang && s.repasSang !== 'NC' ? formatGorgement(s.repasSang) : null;
      // Phlébotomes : état abdominal (femelles), qui tient la même place.
      if (s._type === 'phlebotome') return libelleEtatAbdominal(t, s.etatAbdominal);
      if (s._type === 'culicoide')  return libelleStatutAbdominal(t, s.statutAbdominal);
      return null;
    },
  },
  {
    key:          'mission',
    label:        t('recherchePage.colMission'),
    skeletonWidth: '60%',
    hidden:       'hidden lg:table-cell',
    className:    'text-xs text-fg-muted font-mono',
    render: (s) => s.methode?.localite?.mission?.ordreMission ?? null,
  },
  {
    key:          'localite',
    label:        t('specimenList.colLocalite'),
    skeletonWidth: '70%',
    hidden:       'hidden md:table-cell',
    render: (s) => {
      const loc = s.methode?.localite;
      const label = localiteLabel(loc);
      return (
        <div>
          <div className="text-xs text-fg-muted leading-tight">{label}</div>
          {loc?.nom && (
            <div className="text-2xs text-fg-subtle mt-0.5 italic">{loc.nom}</div>
          )}
        </div>
      );
    },
  },
  {
    key:          'methode',
    label:        t('specimenList.colMethode'),
    skeletonWidth: '60%',
    hidden:       'hidden lg:table-cell',
    render: (s) => {
      const code = methodeCode(s.methode);
      return code
        ? <span className="text-xs font-mono font-semibold text-fg-muted">{code}</span>
        : null;
    },
  },
  {
    key:          'hote',
    label:        t('specimenList.colHote'),
    skeletonWidth: '55%',
    hidden:       'hidden xl:table-cell',
    className:    'text-xs text-fg-muted',
    render: (s) => {
      if (!s.hote && !s.partieCorpsHote) return null;
      return (
        <div>
          {s.hote?.taxonomieHote?.nom && <div className="leading-tight">{s.hote.taxonomieHote.nom}</div>}
          {s.hote?.idTerrain && (
            <Link to={`/hotes/${s.hote.id}`} className="text-2xs font-mono text-primary hover:underline">
              {s.hote.idTerrain}
            </Link>
          )}
          {s.partieCorpsHote && <div className="text-2xs text-fg-subtle italic">{libellePartieCorps(t, s.partieCorpsHote)}</div>}
        </div>
      );
    },
  },
  // Rangement : boîte et position (les tiques ne vont qu'en boîte de tubes).
  {
    key:          'rangement',
    label:        t('recherchePage.colRangement'),
    skeletonWidth: '50%',
    hidden:       'hidden xl:table-cell',
    className:    'text-xs text-fg-muted font-mono whitespace-nowrap',
    render: (s) => s.container?.code
      ? `${s.container.code}${s.position ? ` · ${s.position}` : ''}`
      : null,
  },
  {
    key:          'dateCollecte',
    label:        t('specimenList.colDate'),
    skeletonWidth: '65%',
    hidden:       'hidden sm:table-cell',
    className:    'text-xs text-fg-subtle whitespace-nowrap',
    render: (s) => s.dateCollecte ? new Date(s.dateCollecte).toLocaleDateString(t('common.locale')) : null,
  },
  ];
};


// ── Page ──────────────────────────────────────────────────────
export default function RecherchePage() {
  const t = useT();
  const peut = usePeut();
  const typeLabel = getTypeLabel(t);
  const [searchParams, setSearchParams] = useSearchParams();
  const f = useMemo(() => Object.fromEntries(searchParams.entries()), [searchParams]);

  // Référentiels
  const [projets,         setProjets]         = useState([]);
  const [missions,        setMissions]        = useState([]);
  const [localites,       setLocalites]       = useState([]);
  const [methodes,        setMethodes]        = useState([]);
  const [taxoSelectionnee, setTaxoSelectionnee] = useState(null);
  const [taxonomiesHote,  setTaxonomiesHote]  = useState([]);
  const [solutions,       setSolutions]       = useState([]);

  // Résultats
  const [items,   setItems]   = useState([]);
  const [stats,   setStats]   = useState(null);
  const [total,   setTotal]   = useState(0);
  const [loading,     setLoading]     = useState(false);
  const [showFilters, setShowFilters] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/projets').catch(() => ({ data: { projets: [] } })),
      api.get('/missions'),
      // La taxonomie des spécimens N'EST PLUS préchargée : 12 904 nœuds,
      // 5,7 Mo et 1,8 s à chaque ouverture de l'écran, pour alimenter un menu
      // dont on lit dix lignes. Elle est désormais interrogée à la frappe
      // (cf. chercherTaxonomies). Celle des HÔTES reste préchargée : 25 nœuds.
      api.get('/dictionnaire/taxonomie-hotes',     { params: { actif: 'true' } }),
      api.get('/dictionnaire/solutions-conservation', { params: { actif: 'true' } }),
    ]).then(([p, m, th, s]) => {
      setProjets(p.data.projets   || []);
      setMissions(m.data.missions || []);
      setTaxonomiesHote(th.data.items || []);
      setSolutions(s.data.items    || []);
    });
  }, []);

  // Libellé du filtre taxonomique actif : il vient de l'URL sous forme d'id,
  // et n'a aucune raison de figurer dans la page de résultats affichée.
  useEffect(() => {
    if (!f.taxonomieId) { setTaxoSelectionnee(null); return; }
    if (String(taxoSelectionnee?.value) === String(f.taxonomieId)) return;
    api.get(`/dictionnaire/taxonomie-specimens/${f.taxonomieId}`)
      .then((r) => r.data.item && setTaxoSelectionnee(optionTaxonomie(r.data.item)))
      .catch(() => setTaxoSelectionnee(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.taxonomieId]);

  useEffect(() => {
    if (!f.missionId) { setLocalites([]); return; }
    api.get('/localites', { params: { missionId: f.missionId } })
      .then((r) => setLocalites(r.data.localites || []));
  }, [f.missionId]);

  useEffect(() => {
    if (!f.localiteId) { setMethodes([]); return; }
    api.get('/methodes', { params: { localiteId: f.localiteId } })
      .then((r) => setMethodes(r.data.methodes || []));
  }, [f.localiteId]);

  useEffect(() => {
    const params = Object.fromEntries(searchParams.entries());
    // La requête précédente est annulée quand les filtres changent (2026-09-17).
    // Sans cela, les réponses pouvaient revenir dans le désordre : celle de
    // « Maro » arrivant après celle de « Marofandilia » écrasait le bon
    // résultat par un plus ancien, sans que rien ne le signale.
    const ctrl = new AbortController();
    setLoading(true);
    api.get('/recherche/specimens', { params, signal: ctrl.signal })
      .then((r) => {
        setItems(r.data.items.map((s) => ({ ...s, _key: `${s._type}-${s.id}` })));
        setStats(r.data.stats);
        setTotal(r.data.total);
        setLoading(false);
      })
      .catch((err) => {
        // Une annulation n'est pas un échec : on laisse `loading` à true, la
        // requête qui l'a remplacée est déjà en vol et le rendra à false.
        if (!axios.isCancel(err)) setLoading(false);
      });
    return () => ctrl.abort();
  }, [searchParams]);

  const setFilter = (key, value) => {
    const next = new URLSearchParams(searchParams);
    if (value === '' || value === null || value === undefined) next.delete(key);
    else next.set(key, value);
    if (key === 'projetId')   { next.delete('missionId'); next.delete('localiteId'); next.delete('methodeId'); }
    if (key === 'missionId')  { next.delete('localiteId'); next.delete('methodeId'); }
    if (key === 'localiteId') { next.delete('methodeId'); }
    setSearchParams(next);
  };

  const reset = () => setSearchParams({});

  // Les trois champs LIBRES passent par la temporisation. Les listes
  // déroulantes et les dates, elles, restent immédiates : un choix unique ne
  // produit qu'une requête, il n'y a rien à regrouper.
  const [texteRecherche, setTexteRecherche] = useFiltreTemporise(f.search,   (v) => setFilter('search', v));
  const [texteRegion,    setTexteRegion]    = useFiltreTemporise(f.region,   (v) => setFilter('region', v));
  const [texteDistrict,  setTexteDistrict]  = useFiltreTemporise(f.district, (v) => setFilter('district', v));

  const toggleType = (type) => {
    const current = (f.types || TOUS_TYPES.join(',')).split(',');
    const next = current.includes(type) ? current.filter((ty) => ty !== type) : [...current, type];
    // Tous cochés = aucun filtre transmis, plutôt que la liste complète.
    setFilter('types', next.length === TOUS_TYPES.length ? '' : next.join(','));
  };

  const activeTypes = (f.types || TOUS_TYPES.join(',')).split(',');
  const hasActiveFilters = Object.keys(f).length > 0;
  const filterCount = Object.keys(f).filter((k) => k !== 'types' && f[k]).length;

  // `format` : « standard » ou le code d'un format projet (VectorGrid…).
  // Une réponse d'erreur était auparavant enregistrée telle quelle en .xlsx
  // (un JSON illisible) : on la lit maintenant et on l'affiche.
  const handleExport = async (format = 'standard') => {
    const token = localStorage.getItem('token');
    const params = new URLSearchParams(searchParams);
    if (format !== 'standard') params.set('format', format);
    try {
      const r = await fetch(`${api.defaults.baseURL}/recherche/specimens/export?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!r.ok) {
        const corps = await r.json().catch(() => ({}));
        toast.error(corps.error || t('recherchePage.exportEchec'));
        return;
      }
      const nom = /filename=([^;]+)/.exec(r.headers.get('content-disposition') || '')?.[1]
        ?? `${format === 'standard' ? 'recherche-specimens' : format}-${Date.now()}.xlsx`;
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nom;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(t('recherchePage.exportEchec'));
    }
  };
  const codeProjetFiltre = projets.find((p) => String(p.id) === String(f.projetId))?.code;

  // Recherche serveur du filtre taxonomique. `type` porte les types cochés :
  // ce tri se faisait côté client sur la liste entière, il part maintenant
  // avec la requête. Sans saisie, on affiche les 50 premiers — de quoi ouvrir
  // le menu et voir à quoi il ressemble.
  const chercherTaxonomies = async (q) => {
    const r = await api.get('/dictionnaire/taxonomie-specimens', {
      params: {
        actif: 'true', light: 'true', limit: 50,
        type: activeTypes.join(','),
        ...(q ? { search: q } : {}),
      },
    });
    return (r.data.items || []).map(optionTaxonomie);
  };

  return (
    <div className="flex flex-col gap-4">

      <PageHeader
        icon={Search} iconTone="primary"
        title={t('recherchePage.title')}
        subtitle={
          loading
            ? t('recherchePage.searchingLabel')
            : `${interpolate(t('recherchePage.specimensCount'), { n: total })}${filterCount > 0 ? ` — ${interpolate(t('recherchePage.filtersActiveSuffix'), { n: filterCount })}` : ''}`
        }
        actions={
          <div className="flex items-center gap-2">
            {hasActiveFilters && (
              <Button variant="ghost" size="sm" icon={RotateCcw} onClick={reset}>
                {t('recherchePage.reset')}
              </Button>
            )}
            {/* Toggle filtres — mobile uniquement */}
            <button
              onClick={() => setShowFilters(!showFilters)}
              className="lg:hidden relative inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl border border-border-strong bg-surface hover:bg-surface-2 transition-colors"
            >
              <SlidersHorizontal size={13} />
              {t('recherchePage.filtresLabel')}
              {filterCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-primary text-white text-2xs font-bold flex items-center justify-center">
                  {filterCount}
                </span>
              )}
            </button>
            {peut('donnees.exporter') && (
              <ExportMenu
                disabled={total === 0}
                codeProjet={codeProjetFiltre}
                typeLabel={typeLabel}
                onExport={handleExport}
              />
            )}
          </div>
        }
      />

      {/* Layout 2 colonnes */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">

        {/* Panneau de filtres — desktop : sidebar animée */}
        <div
          className={`hidden lg:block relative flex-shrink-0 self-start sticky top-4
            transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]
            ${sidebarOpen ? 'w-[272px]' : 'w-8'}`}
        >
          {/* Bouton toggle — flottant à l'arête droite */}
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            title={sidebarOpen ? t('recherchePage.hideFilters') : t('recherchePage.showFilters')}
            className="absolute -right-3 top-3.5 z-30 w-6 h-6
              flex items-center justify-center rounded-full
              bg-surface border border-border shadow-md
              hover:bg-primary/10 hover:border-primary/30 hover:shadow-lg
              transition-all duration-200"
          >
            {/* Badge filtre actif visible quand panel fermé */}
            {!sidebarOpen && filterCount > 0 && (
              <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-primary text-white text-2xs font-bold flex items-center justify-center">
                {filterCount}
              </span>
            )}
            <ChevronLeft
              size={12}
              className={`text-fg-subtle transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]
                ${sidebarOpen ? '' : 'rotate-180'}`}
            />
          </button>

          {/* Contenu du panneau */}
          <div
            className={`overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] origin-left
              ${sidebarOpen ? 'opacity-100 scale-x-100' : 'opacity-0 scale-x-90 pointer-events-none'}`}
          >
            <Card padding="none" className="max-h-[calc(100vh-210px)] overflow-y-auto datatable-scroll">
              <div className="px-4 py-3 border-b border-border bg-surface-2/60 flex items-center justify-between sticky top-0 z-10 backdrop-blur-sm">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal size={13} className="text-fg-subtle" />
                  <span className="text-sm font-semibold text-fg">{t('recherchePage.filtresLabel')}</span>
                  {filterCount > 0 && (
                    <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-white text-2xs font-bold">
                      {filterCount}
                    </span>
                  )}
                </div>
                {hasActiveFilters && (
                  <button
                    onClick={reset}
                    title={t('recherchePage.clearAll')}
                    className="text-xs text-fg-subtle hover:text-danger transition-colors flex items-center gap-1"
                  >
                    <RotateCcw size={11} /> {t('recherchePage.resetShort')}
                  </button>
                )}
              </div>

          <FilterSection title={t('recherchePage.sectionType')} icon={Bug}>
            {/* Deux colonnes depuis le quatrième type : « Autre spécimen » ne
                tient pas sur un tiers de la largeur du panneau de filtres. */}
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(typeLabel).map(([key, label]) => {
                const active = activeTypes.includes(key);
                return (
                  <button
                    key={key} type="button" onClick={() => toggleType(key)}
                    className={`text-xs font-medium px-2 py-1.5 rounded-lg border transition-all ${
                      active
                        ? `bg-specimen-${key}/10 text-specimen-${key} border-specimen-${key}`
                        : 'border-border-strong text-fg-subtle hover:bg-surface-2'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </FilterSection>

          <FilterSection title={t('recherchePage.sectionRecherche')} icon={Search}>
            <input type="text" placeholder={t('recherchePage.searchNotesPlaceholder')}
              value={texteRecherche} onChange={(e) => setTexteRecherche(e.target.value)}
              className={inputCls} />
          </FilterSection>

          <FilterSection title={t('recherchePage.sectionLocalisation')} icon={MapPin}>
            <Select
              value={f.projetId || ''}
              onChange={(val) => setFilter('projetId', val)}
              options={[
                { value: '', label: t('recherchePage.allProjects') },
                ...projets.map((p) => ({ value: p.id, label: p.porteur ? `${p.nom} / ${p.porteur}` : p.nom })),
              ]}
            />
            <Select
              value={f.missionId || ''}
              onChange={(val) => setFilter('missionId', val)}
              options={[
                { value: '', label: t('recherchePage.allMissions') },
                ...missions.filter((m) => !f.projetId || m.projet?.id === parseInt(f.projetId))
                  .map((m) => ({ value: m.id, label: m.ordreMission })),
              ]}
            />
            <Select
              value={f.localiteId || ''}
              onChange={(val) => setFilter('localiteId', val)}
              disabled={!f.missionId}
              options={[
                { value: '', label: t('recherchePage.allLocalites') },
                ...localites.map((l) => ({ value: l.id, label: l.nom })),
              ]}
            />
            <Select
              value={f.methodeId || ''}
              onChange={(val) => setFilter('methodeId', val)}
              disabled={!f.localiteId}
              options={[
                { value: '', label: t('recherchePage.allMethodes') },
                ...methodes.map((m) => ({
                  value: m.id,
                  label: `${m.typeMethode?.code ? `[${m.typeMethode.code}] ` : ''}${m.typeMethode?.nom || `#${m.id}`}`,
                })),
              ]}
            />
            <input className={inputCls} placeholder={t('recherchePage.regionPlaceholder')} value={texteRegion} onChange={(e) => setTexteRegion(e.target.value)} />
            <input className={inputCls} placeholder={t('recherchePage.districtPlaceholder')} value={texteDistrict} onChange={(e) => setTexteDistrict(e.target.value)} />
          </FilterSection>

          <FilterSection title={t('recherchePage.sectionPeriode')} icon={Calendar}>
            <div className="space-y-1.5">
              <label className="text-xs text-fg-subtle">{t('recherchePage.fromLabel')}</label>
              <DatePicker value={f.dateDebut || ''} onChange={(val) => setFilter('dateDebut', val)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-fg-subtle">{t('recherchePage.toLabel')}</label>
              <DatePicker value={f.dateFin || ''} onChange={(val) => setFilter('dateFin', val)} />
            </div>
          </FilterSection>

          <FilterSection title={t('recherchePage.sectionTaxonomie')} icon={Bug}>
            <Select
              value={f.taxonomieId || ''}
              onChange={(val) => setFilter('taxonomieId', val)}
              searchPlaceholder={t('recherchePage.searchTaxonomiePlaceholder')}
              // L'option « toutes » reste locale : elle n'existe dans aucune
              // réponse du serveur, et doit rester atteignable pour annuler
              // le filtre même quand la recherche ne ramène rien.
              options={[{ value: '', label: t('recherchePage.allTaxonomies') }]}
              loadOptions={async (q) => [
                { value: '', label: t('recherchePage.allTaxonomies') },
                ...(await chercherTaxonomies(q)),
              ]}
              selectedOption={taxoSelectionnee}
            />
          </FilterSection>

          <FilterSection title={t('recherchePage.sectionBiologie')} icon={Layers} defaultOpen={false}>
            <Select
              value={f.sexe || ''}
              onChange={(val) => setFilter('sexe', val)}
              options={[
                { value: '', label: t('recherchePage.allSexes') },
                { value: 'M', label: t('sexe.M') },
                { value: 'F', label: t('sexe.F') },
                { value: 'inconnu', label: t('sexe.inconnu') },
              ]}
            />
            <Select
              value={f.stade || ''}
              onChange={(val) => setFilter('stade', val)}
              options={[
                { value: '', label: t('recherchePage.allStades') },
                ...STADE_SUGGEST,
              ]}
            />
            {activeTypes.includes('moustique') && (
              <>
                <Select
                  value={f.parite || ''}
                  onChange={(val) => setFilter('parite', val)}
                  options={[
                    { value: '', label: t('recherchePage.allParites') },
                    ...PARITE_OPTIONS.map((p) => ({ value: p, label: p })),
                  ]}
                />
                <Select
                  value={f.repasSang || ''}
                  onChange={(val) => setFilter('repasSang', val)}
                  options={[
                    { value: '', label: t('recherchePage.allBloodStatus') },
                    ...GORGEMENT_OPTIONS,
                  ]}
                />
              </>
            )}
            {activeTypes.includes('tique') && (
              <Select
                value={f.gorge || ''}
                onChange={(val) => setFilter('gorge', val)}
                options={[
                  { value: '', label: t('recherchePage.allBloodStatus') },
                  ...GORGEMENT_OPTIONS_TIQUE,
                ]}
              />
            )}
          </FilterSection>

          {(activeTypes.includes('tique') || activeTypes.includes('puce')) && (
            <FilterSection title={t('recherchePage.sectionHote')} icon={PawPrint} defaultOpen={false}>
              <Select
                value={f.hasHote || ''}
                onChange={(val) => setFilter('hasHote', val)}
                options={[
                  { value: '', label: t('recherchePage.allHotePresence') },
                  { value: 'true', label: t('recherchePage.withHote') },
                  { value: 'false', label: t('recherchePage.withoutHote') },
                ]}
              />
              <Select
                value={f.taxonomieHoteId || ''}
                onChange={(val) => setFilter('taxonomieHoteId', val)}
                searchPlaceholder={t('recherchePage.searchHotePlaceholder')}
                options={[
                  { value: '', label: t('recherchePage.allHotes') },
                  ...taxonomiesHote.map((tax) => ({
                    value: tax.id,
                    label: `[${tax.niveau}] ${tax.parent?.nom ? tax.parent.nom + ' ' : ''}${tax.nom}`,
                  })),
                ]}
              />
            </FilterSection>
          )}

          <FilterSection title={t('recherchePage.sectionConservation')} icon={FlaskConical} defaultOpen={false}>
            <Select
              value={f.solutionId || ''}
              onChange={(val) => setFilter('solutionId', val)}
              options={[
                { value: '', label: t('recherchePage.allSolutions') },
                ...solutions.map((s) => ({ value: s.id, label: s.nom })),
              ]}
            />
          </FilterSection>
            </Card>
          </div>
        </div>

        {/* Panneau de filtres — mobile uniquement */}
        {showFilters && (
          <Card padding="none" className="lg:hidden w-full">
            <div className="px-4 py-3 border-b border-border bg-surface-2/60 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal size={13} className="text-fg-subtle" />
                <span className="text-sm font-semibold text-fg">{t('recherchePage.filtresLabel')}</span>
                {filterCount > 0 && (
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-primary text-white text-2xs font-bold">
                    {filterCount}
                  </span>
                )}
              </div>
              <button onClick={() => setShowFilters(false)} className="text-xs text-fg-subtle hover:text-fg">
                {t('recherchePage.hideFilters')}
              </button>
            </div>
            {/* Sections filtres — identiques au desktop */}
            <FilterSection title={t('recherchePage.sectionType')} icon={Bug}>
              <div className="grid grid-cols-3 gap-1.5">
                {Object.entries(typeLabel).map(([key, label]) => {
                  const active = activeTypes.includes(key);
                  return (
                    <button key={key} type="button" onClick={() => toggleType(key)}
                      className={`text-xs font-medium px-2 py-1.5 rounded-lg border transition-all ${
                        active
                          ? `bg-specimen-${key}/10 text-specimen-${key} border-specimen-${key}`
                          : 'border-border-strong text-fg-subtle hover:bg-surface-2'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </FilterSection>
          </Card>
        )}

        {/* Résultats */}
        <div className="flex-1 min-w-0 flex flex-col gap-3">

          {/* Stats cards — ancrées au-dessus du tableau, ne scrollent jamais */}
          {stats && total > 0 && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card padding="none" className="p-4 border-l-4 border-l-primary">
                <p className="text-xs text-fg-muted mb-1 flex items-center gap-1.5">
                  <Hash size={12} className="text-primary" /> {t('recherchePage.statSpecimens')}
                </p>
                <p className="text-2xl font-bold text-primary leading-none">{stats.total}</p>
                <p className="text-xs text-fg-subtle mt-1.5">{stats.totalIndividus} {t('recherchePage.individualsSuffix')}</p>
              </Card>

              <Card padding="none" className="p-4">
                <p className="text-xs text-fg-muted mb-2 flex items-center gap-1.5">
                  <Bug size={12} className="text-fg-subtle" /> {t('recherchePage.statParType')}
                </p>
                <div className="space-y-1.5">
                  {Object.entries(stats.parType).filter(([, v]) => v > 0).map(([ty, count]) => (
                    <div key={ty} className="flex items-center justify-between">
                      <Badge tone={TYPE_TONE[ty]} size="xs">{typeLabel[ty]}</Badge>
                      <span className="text-xs font-bold text-fg tabular-nums">{count}</span>
                    </div>
                  ))}
                </div>
              </Card>

              <Card padding="none" className="p-4">
                <p className="text-xs text-fg-muted mb-2 flex items-center gap-1.5">
                  <TrendingUp size={12} className="text-fg-subtle" /> {t('recherchePage.statTopEspeces')}
                </p>
                <div className="space-y-1.5">
                  {stats.topEspeces.slice(0, 3).map((e, i) => (
                    <div key={e.nom} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-2xs font-bold text-fg-subtle w-4 text-right flex-shrink-0">
                          {i + 1}.
                        </span>
                        <span className="italic text-xs text-fg truncate">{e.nom}</span>
                      </div>
                      <span className="text-xs font-bold text-fg-muted tabular-nums flex-shrink-0">{e.count}</span>
                    </div>
                  ))}
                  {stats.topEspeces.length === 0 && <p className="text-xs text-fg-subtle">—</p>}
                </div>
              </Card>

              <Card padding="none" className="p-4">
                <p className="text-xs text-fg-muted mb-2 flex items-center gap-1.5">
                  <Calendar size={12} className="text-fg-subtle" /> {t('recherchePage.statPeriode')}
                </p>
                {stats.periode.dateMin ? (
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-fg">
                      {new Date(stats.periode.dateMin).toLocaleDateString(t('common.locale'))}
                    </p>
                    <p className="text-xs text-fg-subtle flex items-center gap-1">
                      <span>→</span>
                      {new Date(stats.periode.dateMax).toLocaleDateString(t('common.locale'))}
                    </p>
                  </div>
                ) : (
                  <p className="text-sm text-fg-subtle">{t('recherchePage.notDated')}</p>
                )}
              </Card>
            </div>
          )}

          {/* Tableau de résultats */}
          {loading ? (
            <Card padding="none" className="overflow-hidden">
              <DataTable
                columns={getResultColumns(t)}
                rows={[]}
                loading={true}
                skeletonRows={10}
                minWidth="900px"
                maxHeight={stats && total > 0 ? 'calc(100vh - 320px)' : 'calc(100vh - 200px)'}
              />
            </Card>
          ) : items.length === 0 ? (
            <EmptyState
              icon={Search}
              title={t('recherchePage.noSpecimenMatch')}
              description={hasActiveFilters ? t('recherchePage.noSpecimenFilterHint') : t('recherchePage.noDataYet')}
              action={hasActiveFilters ? { label: t('recherchePage.reset'), icon: RotateCcw, onClick: reset, variant: 'secondary' } : undefined}
            />
          ) : (
            <Card padding="none" className="overflow-hidden">
              <DataTable
                columns={getResultColumns(t)}
                rows={items}
                keyField="_key"
                loading={false}
                minWidth="900px"
                maxHeight={stats && total > 0 ? 'calc(100vh - 320px)' : 'calc(100vh - 200px)'}
              />
              {total > items.length && (
                <div className="px-4 py-3 border-t border-border bg-surface-2/50 text-xs text-fg-muted text-center">
                  {interpolate(t('recherchePage.displayingCount'), { shown: items.length, total })}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
