import { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { History, ChevronLeft, ChevronDown, ChevronRight } from 'lucide-react';
import api from '../../api/axios';
import { Card, Badge, PageHeader, Spinner, Select, Pagination, DataTable } from '../../components/ui';
import { useT, interpolate } from '../../lib/i18n';

const ACTION_TONE = {
  CREATE:       'success',
  UPDATE:       'info',
  DELETE:       'danger',
  ACTIVATE:     'primary',
  DEACTIVATE:   'default',
  READ:         'default',
  // Authentification. Une tentative échouée est un signal de sécurité : elle
  // doit ressortir visuellement autant qu'une suppression.
  LOGIN:        'primary',
  LOGIN_FAILED: 'danger',
  // Mot de passe par lien à usage unique.
  PASSWORD_RESET_REQUESTED: 'warning',
  PASSWORD_LINK_CREATED:    'info',
  PASSWORD_SET_BY_LINK:     'primary',
};

const ENTITIES = [
  '', 'Moustique', 'Tique', 'Puce', 'Localite', 'MethodeCollecte',
  'ImportMoustiques',
  // Connexions et tentatives échouées. Cet écran est le SEUL endroit où elles
  // sont consultables : elles sont exclues du centre de notifications.
  'Auth',
  'TaxonomieSpecimen', 'TaxonomieHote',
  'TypeMethodeCollecte', 'SolutionConservation', 'TypeEnvironnement', 'TypeHabitat',
  'Personnel', 'ImportPersonnel',
];

export default function AuditLogsPage() {
  const t = useT();
  const [items,       setItems]   = useState([]);
  const [total,       setTotal]   = useState(0);
  const [loading,     setLoading] = useState(true);
  const [filterEntity, setFE]     = useState('');
  const [filterAction, setFA]     = useState('');
  const [expandedId,  setExpId]   = useState(null);
  const [page,        setPage]    = useState(1);
  const [limit,       setLimit]   = useState(50);

  const refresh = async () => {
    setLoading(true);
    try {
      const params = { limit: 200 };
      if (filterEntity) params.entity = filterEntity;
      if (filterAction) params.action = filterAction;
      const r = await api.get('/dictionnaire/audit-logs', { params });
      setItems(r.data.items);
      setTotal(r.data.total);
    } finally { setLoading(false); }
  };

  useEffect(() => {
    refresh();
    setPage(1);
    /* eslint-disable-next-line */
  }, [filterEntity, filterAction]);

  // Pagination côté client sur les items chargés
  const pageCount = Math.ceil(items.length / limit) || 1;
  const paged     = items.slice((page - 1) * limit, page * limit);

  // Colonnes — dépendent de expandedId pour l'icône de la 1re colonne
  const columns = useMemo(() => [
    {
      key: '_expand',
      label: '',
      width: '32px',
      className: 'text-fg-subtle pl-3',
      render: (it) => expandedId === it.id
        ? <ChevronDown size={14} />
        : <ChevronRight size={14} />,
    },
    {
      key: 'createdAt',
      label: t('auditLogsPage.colDate'),
      skeletonWidth: '80%',
      className: 'font-mono text-xs text-fg-muted whitespace-nowrap',
      render: (it) => new Date(it.createdAt).toLocaleString(t('common.locale')),
    },
    {
      key: 'action',
      label: t('auditLogsPage.colAction'),
      skeletonWidth: '55%',
      render: (it) => (
        <Badge tone={ACTION_TONE[it.action] ?? 'default'}>{it.action}</Badge>
      ),
    },
    {
      key: 'entity',
      label: t('auditLogsPage.colEntite'),
      skeletonWidth: '65%',
      render: (it) => <span className="text-fg font-medium">{it.entity}</span>,
    },
    {
      key: 'entityId',
      label: t('auditLogsPage.colId'),
      skeletonWidth: '35%',
      width: '64px',
      className: 'font-mono text-xs text-fg-subtle',
      // Null : opération sur plusieurs lignes (suppression groupée).
      render: (it) => (it.entityId == null ? '—' : `#${it.entityId}`),
    },
    {
      key: 'user',
      label: t('auditLogsPage.colUtilisateur'),
      skeletonWidth: '70%',
      hidden: 'hidden sm:table-cell',
      render: (it) => (
        <span className="text-fg-muted text-xs">
          {it.user ? `${it.user.prenom} ${it.user.nom}` : null}
        </span>
      ),
    },
  ], [expandedId, t]);

  const toggleExpand = (it) =>
    setExpId((prev) => (prev === it.id ? null : it.id));

  const renderExpanded = (it) => {
    if (expandedId !== it.id) return null;
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div>
          <p className="font-semibold text-fg-muted mb-1.5">{t('auditLogsPage.before')}</p>
          <pre className="bg-surface p-2.5 rounded-xl border border-border overflow-auto text-xs text-fg-muted max-h-48">
            {it.oldValues ? JSON.stringify(it.oldValues, null, 2) : '—'}
          </pre>
        </div>
        <div>
          <p className="font-semibold text-fg-muted mb-1.5">{t('auditLogsPage.after')}</p>
          <pre className="bg-surface p-2.5 rounded-xl border border-border overflow-auto text-xs text-fg-muted max-h-48">
            {it.newValues ? JSON.stringify(it.newValues, null, 2) : '—'}
          </pre>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-screen-2xl space-y-5">
      <Link to="/dictionnaire" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg">
        <ChevronLeft size={16} /> {t('auditLogsPage.backToDictionnaire')}
      </Link>

      <PageHeader
        icon={History} iconTone="default"
        title={t('auditLogsPage.title')}
        subtitle={interpolate(t('auditLogsPage.subtitle'), { n: total })}
      />

      {/* Filtres */}
      <Card padding="sm" className="flex flex-wrap gap-2">
        <Select
          value={filterEntity} onChange={setFE}
          wrapperClassName="w-56 flex-shrink-0"
          options={ENTITIES.map((e) => ({ value: e, label: e || t('auditLogsPage.allEntities') }))}
        />
        <Select
          value={filterAction} onChange={setFA}
          wrapperClassName="w-48 flex-shrink-0"
          options={[
            { value: '', label: t('auditLogsPage.allActions') },
            ...Object.keys(ACTION_TONE).map((a) => ({ value: a, label: a })),
          ]}
        />
      </Card>

      {loading ? <Spinner.Block /> : items.length === 0 ? (
        <Card padding="lg" className="text-center text-fg-subtle text-sm">{t('auditLogsPage.noEntry')}</Card>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <DataTable
            columns={columns}
            rows={paged}
            loading={false}
            density="compact"
            onRowClick={toggleExpand}
            rowClassName={(it) => expandedId === it.id ? 'bg-surface-2/40' : ''}
            renderExpanded={renderExpanded}
            minWidth="560px"
            maxHeight="calc(100vh - 290px)"
            empty={<span className="text-fg-subtle text-sm">{t('auditLogsPage.noEntry')}</span>}
          />

          <Pagination
            page={page} pages={pageCount} total={items.length} limit={limit}
            onChange={setPage}
            onLimitChange={(n) => { setLimit(n); setPage(1); }}
          />
        </Card>
      )}
    </div>
  );
}
