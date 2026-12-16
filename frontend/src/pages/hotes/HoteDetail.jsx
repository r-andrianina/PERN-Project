import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  PawPrint, Stethoscope, FileText, Bug,
  Pencil, Trash2, Save, X, MapPin, Beaker, Plus, Ruler,
} from 'lucide-react';
import api from '../../api/axios';
import { Card, Badge, Button, PageHeader, Spinner, Select, Breadcrumb } from '../../components/ui';
import { usePeut } from '../../hooks/usePeut';
import { toast } from '../../lib/toast';
import { dialog } from '../../lib/dialog';
import { taxoLabel as _taxoLabel } from '../../utils/taxoLabel';
import { useT, interpolate } from '../../lib/i18n';
import { libellePartieCorps } from '../../utils/tique';
import SpecimenIcon from '../../components/SpecimenIcon';
import { formatStade } from '../../utils/stade';
import { formatGorgementTique } from '../../utils/gorgement';


const SEXE_TONE  = { M: 'info', F: 'danger', inconnu: 'default' };
const taxoLabel   = (tx) => tx ? _taxoLabel(tx) : '—';

function Field({ label, children }) {
  return (
    <div>
      <p className="text-2xs text-fg-subtle uppercase tracking-wider font-medium mb-0.5">{label}</p>
      <div className="text-sm text-fg">{children}</div>
    </div>
  );
}

function SidebarRow({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 border-b border-border last:border-0">
      <span className="text-xs text-fg-subtle shrink-0">{label}</span>
      <span className="text-xs text-fg font-medium text-right leading-relaxed">{children}</span>
    </div>
  );
}

function SidebarSection({ icon: Icon, iconClass, label, children }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 mb-2">
        {Icon && <Icon size={12} className={iconClass ?? 'text-fg-subtle'} />}
        <p className="text-2xs font-semibold text-fg-subtle uppercase tracking-wider">{label}</p>
      </div>
      {children}
    </div>
  );
}

function EditSelect({ label, value, onChange, options, disabled }) {
  return (
    <div>
      <label className="text-xs text-fg-subtle font-medium block mb-1">{label}</label>
      <Select
        value={value}
        onChange={(val) => onChange({ target: { value: val } })}
        disabled={disabled}
        options={options}
      />
    </div>
  );
}

// Biométrie et dissection (2026-12-09) — micromammifères surtout.
const CHAMPS_BIOMETRIE = ['poidsG', 'teteCorpsMm', 'queueMm', 'oreilleMm', 'pattePosterieure', 'dissection'];
const UNITE = { poidsG: 'g', teteCorpsMm: 'mm', queueMm: 'mm', oreilleMm: 'mm', pattePosterieure: 'mm' };

export default function HoteDetail() {
  const t = useT();
  const SEXE_LABEL = { M: t('sexe.M'), F: t('sexe.F'), inconnu: t('sexe.inconnu') };
  const { id } = useParams();
  const navigate = useNavigate();
  const peut = usePeut();
  const canEdit   = peut('specimens.saisir');
  const canDelete = peut('donnees.supprimer');

  const [hote,       setHote]       = useState(null);
  const [taxonomies, setTaxonomies] = useState([]);
  const [loadError,  setLoadError]  = useState(null);
  const [loading,    setLoading]    = useState(true);
  const [editing,    setEditing]    = useState(false);
  const [saving,     setSaving]     = useState(false);
  const [deleting,   setDeleting]   = useState(false);
  const [editForm,   setEditForm]   = useState({});
  const [tiques,     setTiques]     = useState(null);
  const [puces,      setPuces]      = useState(null);

  useEffect(() => {
    Promise.all([
      api.get(`/hotes/${id}`),
      api.get('/dictionnaire/taxonomie-hotes', { params: { niveau: 'espece', actif: 'true' } }),
    ])
      .then(([hRes, tRes]) => {
        setHote(hRes.data.hote);
        setTaxonomies(tRes.data.items || []);
      })
      .catch(() => setLoadError(t('hoteDetail.loadError')))
      .finally(() => setLoading(false));
  }, [id, t]);

  // Tiques prélevées sur cet hôte : la fiche n'en donnait que le nombre.
  useEffect(() => {
    api.get('/tiques', { params: { hoteId: id, limit: 200 } })
      .then((r) => setTiques(r.data.items ?? r.data.tiques ?? []))
      .catch(() => setTiques([]));
    // Puces : lots importés des fiches de capture (2026-12-09) ou saisis.
    api.get('/puces', { params: { hoteId: id, limit: 200 } })
      .then((r) => setPuces(r.data.items ?? r.data.puces ?? []))
      .catch(() => setPuces([]));
  }, [id]);

  const startEdit = () => {
    const h = hote;
    setEditForm({
      taxonomieHoteId: String(h.taxonomieHoteId),
      especeLocale:    h.especeLocale || '',
      age:             h.age          || '',
      sexe:            h.sexe,
      etatSante:       h.etatSante    || '',
      vaccination:     h.vaccination  || '',
      notes:           h.notes        || '',
      ...Object.fromEntries(CHAMPS_BIOMETRIE.map((k) => [k, h[k] ?? ''])),
    });
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await api.put(`/hotes/${id}`, {
        ...editForm,
        taxonomieHoteId: parseInt(editForm.taxonomieHoteId),
        especeLocale:    editForm.especeLocale || null,
        age:             editForm.age          || null,
        etatSante:       editForm.etatSante    || null,
        vaccination:     editForm.vaccination  || null,
        notes:           editForm.notes        || null,
        // '' → null côté serveur : une mesure effacée est vidée.
        ...Object.fromEntries(CHAMPS_BIOMETRIE.map((k) => [k, editForm[k] === '' ? null : editForm[k]])),
      });
      setHote(r.data.hote);
      setEditing(false);
      toast.success(t('hoteDetail.updateSuccess'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('hoteDetail.updateError'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const ok = await dialog.confirm({
      title: t('hoteDetail.deleteTitle'),
      message: hote.idTerrain
        ? interpolate(t('hoteDetail.deleteMessageNamed'), { label: hote.idTerrain })
        : interpolate(t('hoteDetail.deleteMessageId'), { id }),
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.delete(`/hotes/${id}`);
      toast.success(t('hoteDetail.deleteSuccess'));
      navigate('/hotes');
    } catch (err) {
      toast.error(err.response?.data?.error || t('hoteDetail.deleteError'));
      setDeleting(false);
    }
  };

  if (loading) return <Spinner.Block label={t('common.loading')} height="h-40" />;

  if (loadError || !hote) return (
    <div className="text-center py-20 space-y-3">
      <p className="text-fg-muted">{loadError || t('hoteDetail.notFound')}</p>
      <Link to="/hotes" className="text-primary text-sm hover:underline">{t('hoteDetail.backToHotes')}</Link>
    </div>
  );

  const h = hote;

  const taxoOptions = taxonomies.map(tax => ({
    value: String(tax.id),
    label: tax.parent ? `${tax.parent.nom} ${tax.nom}` : tax.nom,
  }));
  const sexeOptions = [{ value: 'M', label: t('sexe.M') }, { value: 'F', label: t('sexe.F') }, { value: 'inconnu', label: t('sexe.inconnu') }];
  const etatOptions = [{ value: '', label: '—' }, ...[
    ['Bon', t('hoteDetail.etatBon')],
    ['Moyen', t('hoteDetail.etatMoyen')],
    ['Mauvais', t('hoteDetail.etatMauvais')],
    ['Mort', t('hoteDetail.etatMort')],
  ].map(([v, label]) => ({ value: v, label }))];

  // Données de localisation
  const loc      = h.methode?.localite;
  const geoLabel = [loc?.region, loc?.district, loc?.commune].filter(Boolean).join(' · ');
  const methodeIdentifiant = h.methode?.typeMethode
    ? `${h.methode.typeMethode.code}_${h.methode.numero ?? 1}`
    : null;
  const totalSpecimens = (h._count?.tiques || 0) + (h._count?.puces || 0);

  return (
    <div className="space-y-5">
      <Breadcrumb items={[
        { label: t('hoteDetail.breadcrumbLabel'), to: '/hotes' },
        { label: h.idTerrain ?? `#${h.id}` },
      ]} />

      <PageHeader
        icon={() => <PawPrint size={18} className="text-warning" />}
        iconTone="warning"
        title={<span className="italic">{taxoLabel(h.taxonomieHote)}</span>}
        subtitle={t('hoteDetail.subtitle')}
        actions={null}
      />

      <div className="grid grid-cols-1 xl:grid-cols-[1fr,300px] gap-5 items-start">

        {/* ══ Colonne principale ══ */}
        <div className="space-y-4">

          {/* Identification */}
          <Card>
            <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
              <PawPrint size={15} className="text-warning" />
              <h2 className="text-sm font-semibold text-fg">{t('hoteDetail.identification')}</h2>
            </div>

            {editing ? (
              <div className="space-y-4">
                <EditSelect label={t('hoteDetail.especeHoteRef')} value={editForm.taxonomieHoteId}
                  onChange={e => setEditForm(f => ({ ...f, taxonomieHoteId: e.target.value }))}
                  options={taxoOptions} />
                <div>
                  <label className="text-xs text-fg-subtle font-medium block mb-1">{t('hoteDetail.especeLocaleLabel')}</label>
                  <input type="text" value={editForm.especeLocale}
                    onChange={e => setEditForm(f => ({ ...f, especeLocale: e.target.value }))}
                    placeholder={t('hoteDetail.especeLocalePlaceholder')}
                    className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <EditSelect label={t('hoteDetail.sexe')} value={editForm.sexe}
                    onChange={e => setEditForm(f => ({ ...f, sexe: e.target.value }))}
                    options={sexeOptions} />
                  <div>
                    <label className="text-xs text-fg-subtle font-medium block mb-1">{t('hoteDetail.age')}</label>
                    <input type="text" value={editForm.age}
                      onChange={e => setEditForm(f => ({ ...f, age: e.target.value }))}
                      placeholder={t('hoteDetail.agePlaceholder')}
                      className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg"
                    />
                  </div>
                  <EditSelect label={t('hoteDetail.etatSante')} value={editForm.etatSante}
                    onChange={e => setEditForm(f => ({ ...f, etatSante: e.target.value }))}
                    options={etatOptions} />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div className="col-span-2 md:col-span-3">
                  <Field label={t('hoteDetail.especeHote')}>
                    <span className="italic font-semibold text-fg">{taxoLabel(h.taxonomieHote)}</span>
                    {h.taxonomieHote?.nomCommun && (
                      <span className="not-italic text-fg-subtle text-xs ml-1.5">({h.taxonomieHote.nomCommun})</span>
                    )}
                  </Field>
                </div>
                {h.especeLocale && <Field label={t('hotesPage.colEspeceLocale')}>{h.especeLocale}</Field>}
                <Field label={t('hoteDetail.sexe')}>
                  <Badge tone={SEXE_TONE[h.sexe] ?? 'default'}>{SEXE_LABEL[h.sexe] ?? '—'}</Badge>
                </Field>
                {h.age       && <Field label={t('hoteDetail.age')}>{h.age}</Field>}
                {h.etatSante && <Field label={t('hoteDetail.etatSante')}>{h.etatSante}</Field>}
              </div>
            )}
          </Card>

          {/* Biométrie et dissection */}
          {(editing || CHAMPS_BIOMETRIE.some((k) => h[k] !== null && h[k] !== undefined && h[k] !== '')) && (
            <Card>
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
                <Ruler size={15} className="text-info" />
                <h2 className="text-sm font-semibold text-fg">{t('hoteDetail.biometrie')}</h2>
              </div>
              {editing ? (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  {CHAMPS_BIOMETRIE.map((k) => (
                    <div key={k} className={k === 'dissection' ? 'col-span-2 md:col-span-1' : ''}>
                      <label className="text-xs text-fg-subtle font-medium block mb-1">
                        {t(`hoteDetail.${k}`)}{UNITE[k] ? ` (${UNITE[k]})` : ''}
                      </label>
                      <input
                        type={['pattePosterieure', 'dissection'].includes(k) ? 'text' : 'number'}
                        min="0" step="any" value={editForm[k]}
                        onChange={e => setEditForm(f => ({ ...f, [k]: e.target.value }))}
                        placeholder={k === 'pattePosterieure' ? '35+2' : k === 'dissection' ? 'EX/T:30+10/VS-' : ''}
                        className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  {CHAMPS_BIOMETRIE.filter((k) => h[k] !== null && h[k] !== undefined && h[k] !== '').map((k) => (
                    <Field key={k} label={t(`hoteDetail.${k}`)}>
                      <span className={k === 'dissection' ? 'font-mono text-xs' : ''}>
                        {h[k]}{UNITE[k] ? ` ${UNITE[k]}` : ''}
                      </span>
                    </Field>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* Puces prélevées */}
          {(h._count?.puces > 0) && (
            <Card>
              <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-border">
                <div className="flex items-center gap-2">
                  <SpecimenIcon type="puce" size={15} />
                  <h2 className="text-sm font-semibold text-fg">
                    {interpolate(t('hoteDetail.pucesPrelevees'), { n: (puces ?? []).reduce((n, p) => n + (p.nombre ?? 1), 0) })}
                  </h2>
                </div>
              </div>
              {puces === null ? (
                <Spinner.Block height="h-16" />
              ) : (
                <ul className="divide-y divide-border -my-1.5">
                  {puces.map((p) => (
                    <li key={p.id} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                      <Link to={`/specimens/puces/${p.id}`} className="font-mono text-primary hover:underline min-w-[5rem]">
                        {p.idTerrain ?? `#${p.id}`}
                      </Link>
                      <span className="italic text-fg">{taxoLabel(p.taxonomie)}</span>
                      <span className="text-fg-muted">
                        {[p.stade && formatStade(p.stade), p.sexe !== 'inconnu' && SEXE_LABEL[p.sexe], p.nombre > 1 && `× ${p.nombre}`]
                          .filter(Boolean).join(' · ')}
                      </span>
                      {p.solution?.nom && <Badge size="xs" tone="default">{p.solution.nom}</Badge>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}

          {/* Tiques prélevées */}
          <Card>
            <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <SpecimenIcon type="tique" size={15} />
                <h2 className="text-sm font-semibold text-fg">
                  {interpolate(t('hoteDetail.tiquesPrelevees'), { n: h._count?.tiques || 0 })}
                </h2>
              </div>
              {canEdit && (
                <Link to={`/specimens/tiques/nouveau?methodeId=${h.methodeId}&hoteId=${h.id}`} className="btn-secondary text-xs">
                  <Plus size={13} /> {t('hoteDetail.ajouterTique')}
                </Link>
              )}
            </div>
            {tiques === null ? (
              <Spinner.Block height="h-16" />
            ) : tiques.length === 0 ? (
              <p className="text-xs text-fg-subtle italic">{t('hoteDetail.aucuneTique')}</p>
            ) : (
              <ul className="divide-y divide-border -my-1.5">
                {tiques.map((tq) => (
                  <li key={tq.id} className="py-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
                    <Link to={`/specimens/tiques/${tq.id}`} className="font-mono text-primary hover:underline min-w-[5rem]">
                      {tq.idTerrain ?? `#${tq.id}`}
                    </Link>
                    <span className="italic text-fg">{taxoLabel(tq.taxonomie)}</span>
                    <span className="text-fg-muted">
                      {[tq.stade && formatStade(tq.stade), tq.sexe !== 'inconnu' && SEXE_LABEL[tq.sexe], tq.nombre > 1 && `× ${tq.nombre}`]
                        .filter(Boolean).join(' · ')}
                    </span>
                    {['G', 'PG'].includes(tq.gorge) && <Badge size="xs" tone="danger">{formatGorgementTique(tq.gorge)}</Badge>}
                    {tq.partieCorpsHote && <span className="text-fg-subtle">{libellePartieCorps(t, tq.partieCorpsHote)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Vaccination */}
          {(h.vaccination || editing) && (
            <Card>
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
                <Stethoscope size={15} className="text-success" />
                <h2 className="text-sm font-semibold text-fg">{t('hoteDetail.vaccination')}</h2>
              </div>
              {editing ? (
                <textarea rows={3} value={editForm.vaccination}
                  onChange={e => setEditForm(f => ({ ...f, vaccination: e.target.value }))}
                  placeholder={t('hoteDetail.vaccinationPlaceholder')}
                  className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg resize-none"
                />
              ) : (
                <p className="text-sm text-fg-muted whitespace-pre-line">{h.vaccination}</p>
              )}
            </Card>
          )}

          {/* Notes */}
          {(h.notes || editing) && (
            <Card>
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
                <FileText size={15} className="text-gray-400" />
                <h2 className="text-sm font-semibold text-fg">{t('hoteDetail.notes')}</h2>
              </div>
              {editing ? (
                <textarea rows={4} value={editForm.notes}
                  onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder={t('hoteDetail.notesPlaceholder')}
                  className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg resize-none"
                />
              ) : (
                <p className="text-sm text-fg-muted whitespace-pre-line">{h.notes}</p>
              )}
            </Card>
          )}

        </div>

        {/* ══ Sidebar ══ */}
        <aside className="space-y-3 xl:sticky xl:top-4 self-start">

          {/* Actions */}
          {canEdit && (
            <Card padding="sm">
              <p className="text-2xs font-semibold text-fg-subtle uppercase tracking-wider mb-2.5">{t('hoteDetail.actions')}</p>
              <div className="space-y-2">
                {editing ? (
                  <>
                    <Button variant="primary" className="w-full justify-center" icon={Save}
                      loading={saving} onClick={handleSave}>{t('hoteDetail.save')}</Button>
                    <Button variant="secondary" className="w-full justify-center" icon={X}
                      onClick={() => setEditing(false)} disabled={saving}>{t('hoteDetail.cancel')}</Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" className="w-full justify-center" icon={Pencil}
                      onClick={startEdit}>{t('hoteDetail.edit')}</Button>
                    {canDelete && (
                      <Button variant="danger" className="w-full justify-center" icon={Trash2}
                        loading={deleting} onClick={handleDelete}>{t('hoteDetail.delete')}</Button>
                    )}
                  </>
                )}
              </div>
            </Card>
          )}

          {/* ID terrain */}
          {h.idTerrain && (
            <Card padding="sm" tone="primary">
              <p className="text-2xs text-fg-subtle uppercase tracking-wider font-medium mb-1">{t('hoteDetail.identifiantHote')}</p>
              <p className="font-mono font-bold text-primary text-sm">{h.idTerrain}</p>
            </Card>
          )}

          {/* Localisation */}
          <Card padding="sm">
            <SidebarSection icon={MapPin} iconClass="text-danger" label={t('hoteDetail.localisation')}>
              <div className="flex flex-wrap items-center gap-1 text-xs text-fg-muted mb-2">
                <span className="font-semibold text-fg">
                  {loc?.mission?.projet?.nom || loc?.mission?.projet?.code || '—'}
                </span>
                <span className="text-fg-subtle">›</span>
                <span>{loc?.mission?.ordreMission || '—'}</span>
                <span className="text-fg-subtle">›</span>
                <span className="font-semibold text-fg">{loc?.fokontany || loc?.nom || '—'}</span>
              </div>
              {geoLabel && (
                <p className="text-xs text-fg-subtle mb-3">{geoLabel}</p>
              )}
            </SidebarSection>

            <div className="border-t border-border my-2.5" />

            <SidebarSection icon={Beaker} iconClass="text-info" label={t('hoteDetail.methodeCollecte')}>
              {h.methode?.typeMethode ? (
                <div className="text-xs text-fg font-medium">
                  <span>{h.methode.typeMethode.nom}</span>
                  {methodeIdentifiant && (
                    <>
                      <span className="text-fg-subtle mx-1.5">|</span>
                      <span className="font-mono text-primary">{methodeIdentifiant}</span>
                    </>
                  )}
                </div>
              ) : (
                <span className="text-xs text-fg-subtle">—</span>
              )}
            </SidebarSection>
          </Card>

          {/* Spécimens liés */}
          <Card padding="sm">
            <SidebarSection icon={Bug} iconClass="text-primary" label={t('hoteDetail.specimensCollected')}>
              <SidebarRow label={t('hoteDetail.tiques')}>{h._count?.tiques || 0}</SidebarRow>
              <SidebarRow label={t('hoteDetail.puces')}>{h._count?.puces || 0}</SidebarRow>
              <SidebarRow label={t('hoteDetail.total')}>
                <Badge tone={totalSpecimens > 0 ? 'success' : 'default'}>{totalSpecimens}</Badge>
              </SidebarRow>
            </SidebarSection>
          </Card>

        </aside>
      </div>
    </div>
  );
}
