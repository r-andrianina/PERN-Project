// Fiche d'un phlébotome — table propre depuis le 2026-12-04, calquée sur
// PuceDetail (sans hôte), avec état abdominal et montage sur lame.
import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useEspecesTaxonomie } from '../../hooks/useEspecesTaxonomie';
import {
  Microscope, FlaskConical, FileText,
  Pencil, Trash2, Save, X, MapPin, Beaker,
} from 'lucide-react';
import api from '../../api/axios';
import { Card, Badge, Button, PageHeader, Spinner, Breadcrumb, DatePicker } from '../../components/ui';
import SpecimenIcon from '../../components/SpecimenIcon';
import { usePeut } from '../../hooks/usePeut';
import { toast } from '../../lib/toast';
import { dialog } from '../../lib/dialog';
import { STADE_OPTIONS_PHLEBOTOME, formatStade } from '../../utils/stade';
import { optionsEtatAbdominal, optionsMontage, libelleEtatAbdominal, libelleMontage, montageVersForm, montageDepuisForm } from '../../utils/phlebotome';
import { taxoLabel as _taxoLabel } from '../../utils/taxoLabel';
import { useT, interpolate } from '../../lib/i18n';
import { Field, SidebarRow, SidebarSection, EditSelect } from '../../components/SpecimenDetailParts';
import AnalysesLabo from '../../components/AnalysesLabo';
import HistoriqueDeplacements from '../../components/HistoriqueDeplacements';
import HistoriqueDeterminations from '../../components/identification/HistoriqueDeterminations';

const SEXE_TONE  = { M: 'info', F: 'danger', inconnu: 'default' };
const taxoLabel  = (tx) => tx ? _taxoLabel(tx) : '—';

export default function PhlebotomeDetail() {
  const t = useT();
  const SEXE_LABEL = { M: t('sexe.M'), F: t('sexe.F'), inconnu: t('sexe.inconnu') };
  const { id } = useParams();
  const navigate = useNavigate();
  const peut = usePeut();
  const peutSupprimer = peut('donnees.supprimer');
  const peutModifier  = peut('specimens.saisir');

  const [specimen,   setSpecimen]   = useState(null);
  const [solutions,  setSolutions]  = useState([]);
  const [loadError,  setLoadError]  = useState(null);
  const [loading,    setLoading]    = useState(true);
  const [editing,    setEditing]    = useState(false);
  const [saving,     setSaving]     = useState(false);
  const [deleting,   setDeleting]   = useState(false);
  const [editForm,   setEditForm]   = useState({});
  const { chercherEspeces, optionTaxonomie } = useEspecesTaxonomie('phlebotome', editForm.taxonomieId);

  useEffect(() => {
    Promise.all([
      api.get(`/phlebotomes/${id}`),
      api.get('/dictionnaire/solutions-conservation', { params: { actif: 'true' } }),
    ])
      .then(([pRes, sRes]) => {
        setSpecimen(pRes.data.phlebotome);
        setSolutions(sRes.data.items || []);
      })
      .catch(() => setLoadError(t('specimenDetail.loadError')))
      .finally(() => setLoading(false));
  }, [id, t]);

  const startEdit = () => {
    const p = specimen;
    setEditForm({
      taxonomieId:  String(p.taxonomieId),
      nombre:       String(p.nombre),
      sexe:         p.sexe,
      stade:        p.stade || '',
      etatAbdominal: p.etatAbdominal || '',
      montage:      montageVersForm(p.montage),
      solutionId:   p.solutionId ? String(p.solutionId) : '',
      dateCollecte: p.dateCollecte ? p.dateCollecte.split('T')[0] : '',
      notes:        p.notes || '',
    });
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const r = await api.put(`/phlebotomes/${id}`, {
        ...editForm,
        taxonomieId:  parseInt(editForm.taxonomieId),
        nombre:       parseInt(editForm.nombre),
        solutionId:   editForm.solutionId ? parseInt(editForm.solutionId) : null,
        stade:        editForm.stade || null,
        // Un mâle n'a pas d'état abdominal (le serveur le refuse).
        etatAbdominal: editForm.sexe === 'M' ? null : (editForm.etatAbdominal || null),
        montage:      montageDepuisForm(editForm.montage),
        dateCollecte: editForm.dateCollecte || null,
      });
      setSpecimen(r.data.phlebotome);
      setEditing(false);
      toast.success(t('phlebotome.updated'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('specimenDetail.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const ok = await dialog.confirm({
      title: t('phlebotome.deleteTitle'),
      message: `${specimen.idTerrain ? `« ${specimen.idTerrain} »` : interpolate(t('specimenDetail.specimenN'), { id })} ${t('specimenDetail.deleteConfirmSuffix')}`,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await api.delete(`/phlebotomes/${id}`);
      toast.success(t('phlebotome.deleted'));
      navigate('/specimens/phlebotomes');
    } catch (err) {
      toast.error(err.response?.data?.error || t('specimenDetail.deleteError'));
      setDeleting(false);
    }
  };

  if (loading) return <Spinner.Block label={t('specimenList.loading')} height="h-40" />;

  if (loadError || !specimen) return (
    <div className="text-center py-20 space-y-3">
      <p className="text-fg-muted">{loadError || t('specimenDetail.notFound')}</p>
      <Link to="/specimens/phlebotomes" className="text-primary text-sm hover:underline">{t('phlebotome.backToList')}</Link>
    </div>
  );

  const p = specimen;

  const solutionOptions = [{ value: '', label: t('specimenDetail.none') }, ...solutions.map(s => ({ value: String(s.id), label: s.nom + (s.temperature ? ` (${s.temperature})` : '') }))];
  const stadeOptions    = [{ value: '', label: '—' }, ...STADE_OPTIONS_PHLEBOTOME];
  const sexeOptions     = [{ value: 'M', label: t('sexe.M') }, { value: 'F', label: t('sexe.F') }, { value: 'inconnu', label: t('sexe.inconnu') }];

  const loc                = p.methode?.localite;
  const geoLabel           = [loc?.region, loc?.district, loc?.commune].filter(Boolean).join(' · ');
  const methodeIdentifiant = p.methode?.typeMethode
    ? `${p.methode.typeMethode.code}_${p.methode.numero ?? 1}`
    : null;

  return (
    <div className="space-y-5">
      <Breadcrumb items={[
        { label: t('dashboard.phlebotomes'), to: '/specimens/phlebotomes' },
        { label: p.idTerrain ?? `#${p.id}` },
      ]} />

      <PageHeader
        icon={() => <SpecimenIcon type="phlebotome" size={18} />}
        iconTone="specimen-phlebotome"
        title={<span className="italic">{taxoLabel(p.taxonomie)}</span>}
        subtitle={t('specimenTypes.phlebotome')}
        actions={null}
      />

      <div className="grid grid-cols-1 xl:grid-cols-[1fr,300px] gap-5 items-start">

        {/* ══ Colonne principale ══ */}
        <div className="space-y-4">

          {/* Analyses de laboratoire — en tete : c'est la question centrale
              d'une fiche specimen pour un institut qui collecte des vecteurs
              afin de les tester. */}
          <AnalysesLabo specimenType="phlebotome" specimenId={p.id} />

          {/* Identification */}
          <Card>
            <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
              <Microscope size={15} className="text-blue-500" />
              <h2 className="text-sm font-semibold text-fg">{t('specimenDetail.identification')}</h2>
            </div>

            {editing ? (
              <div className="space-y-4">
                <EditSelect label={t('specimenDetail.genreEspece')} value={editForm.taxonomieId}
                  onChange={e => setEditForm(f => ({ ...f, taxonomieId: e.target.value }))}
                  loadOptions={chercherEspeces} selectedOption={optionTaxonomie} />
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs text-fg-subtle font-medium block mb-1">{t('specimenDetail.nombre')}</label>
                    <input type="number" min="1" value={editForm.nombre}
                      onChange={e => setEditForm(f => ({ ...f, nombre: e.target.value }))}
                      className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg"
                    />
                  </div>
                  <EditSelect label={t('specimenDetail.stade')} value={editForm.stade}
                    onChange={e => setEditForm(f => ({ ...f, stade: e.target.value }))}
                    options={stadeOptions} />
                  <EditSelect label={t('specimenDetail.sexe')} value={editForm.sexe}
                    onChange={e => setEditForm(f => ({ ...f, sexe: e.target.value }))}
                    options={sexeOptions} />
                  <EditSelect label={t('phlebotome.etatAbdominal')} value={editForm.sexe === 'M' ? '' : editForm.etatAbdominal}
                    onChange={e => setEditForm(f => ({ ...f, etatAbdominal: e.target.value }))}
                    options={[{ value: '', label: '—' }, ...optionsEtatAbdominal(t)]}
                    disabled={editForm.sexe === 'M'} />
                  <EditSelect label={t('phlebotome.montage')} value={editForm.montage}
                    onChange={e => setEditForm(f => ({ ...f, montage: e.target.value }))}
                    options={[{ value: '', label: '—' }, ...optionsMontage(t)]} />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div className="col-span-2 md:col-span-3">
                  <Field label={t('specimenDetail.genreEspece')}>
                    <span className="italic font-semibold text-specimen-phlebotome">{taxoLabel(p.taxonomie)}</span>
                  </Field>
                </div>
                <Field label={t('specimenDetail.sexe')}><Badge tone={SEXE_TONE[p.sexe] ?? 'default'}>{SEXE_LABEL[p.sexe] ?? '—'}</Badge></Field>
                <Field label={t('specimenDetail.nombre')}>{p.nombre}</Field>
                {p.stade && <Field label={t('specimenDetail.stade')}>{formatStade(p.stade)}</Field>}
                {p.sexe !== 'M' && <Field label={t('phlebotome.etatAbdominal')}>{libelleEtatAbdominal(t, p.etatAbdominal)}</Field>}
                <Field label={t('phlebotome.montage')}>{libelleMontage(t, p.montage)}</Field>
              </div>
            )}
          </Card>

          {/* Conservation — mode édition uniquement */}
          {editing && (
            <Card>
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
                <FlaskConical size={15} className="text-purple-500" />
                <h2 className="text-sm font-semibold text-fg">{t('specimenDetail.conservation')}</h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <EditSelect label={t('specimenDetail.solutionConservation')} value={editForm.solutionId}
                  onChange={e => setEditForm(f => ({ ...f, solutionId: e.target.value }))}
                  options={solutionOptions} />
                <div>
                  <label className="text-xs text-fg-subtle font-medium block mb-1">{t('specimenDetail.dateCollecte')}</label>
                  <DatePicker value={editForm.dateCollecte}
                    onChange={val => setEditForm(f => ({ ...f, dateCollecte: val }))}
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Notes */}
          {(p.notes || editing) && (
            <Card>
              <div className="flex items-center gap-2 mb-4 pb-3 border-b border-border">
                <FileText size={15} className="text-gray-400" />
                <h2 className="text-sm font-semibold text-fg">{t('specimenDetail.notesObservations')}</h2>
              </div>
              {editing ? (
                <textarea rows={4} value={editForm.notes}
                  onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder={t('specimenDetail.notesPlaceholder')}
                  className="w-full text-sm border border-border rounded-xl px-3 py-2 bg-surface text-fg resize-none"
                />
              ) : (
                <p className="text-sm text-fg-muted whitespace-pre-line">{p.notes}</p>
              )}
            </Card>
          )}

        </div>

        {/* ══ Sidebar ══ */}
        <aside className="space-y-3 xl:sticky xl:top-4 self-start">

          {/* Actions */}
          {(peutModifier || peutSupprimer) && (
          <Card padding="sm" level="secondary">
            <p className="text-2xs font-semibold text-fg-subtle uppercase tracking-wider mb-2.5">{t('specimenDetail.actions')}</p>
            <div className="space-y-2">
              {editing ? (
                <>
                  <Button variant="primary" className="w-full justify-center" icon={Save}
                    loading={saving} onClick={handleSave}>{t('common.save')}</Button>
                  <Button variant="secondary" className="w-full justify-center" icon={X}
                    onClick={() => setEditing(false)} disabled={saving}>{t('common.cancel')}</Button>
                </>
              ) : (
                <>
                  {peutModifier && (
                    <Button variant="outline" className="w-full justify-center" icon={Pencil}
                      onClick={startEdit}>{t('common.edit')}</Button>
                  )}
                  {peutSupprimer && (
                    <Button variant="danger" className="w-full justify-center" icon={Trash2}
                      loading={deleting} onClick={handleDelete}>{t('common.delete')}</Button>
                  )}
                </>
              )}
            </div>
          </Card>
          )}

          {/* ID terrain */}
          {p.idTerrain && (
            <Card padding="sm" tone="primary">
              <p className="text-2xs text-fg-subtle uppercase tracking-wider font-medium mb-1">{t('specimenDetail.idTerrain')}</p>
              <p className="font-mono font-bold text-primary text-sm">{p.idTerrain}</p>
            </Card>
          )}

          {/* Localisation */}
          <Card padding="sm" level="secondary">
            <SidebarSection icon={MapPin} iconClass="text-danger" label={t('specimenDetail.localisation')}>
              <div className="flex flex-wrap items-center gap-1 text-xs text-fg-muted mb-2">
                <span className="font-semibold text-fg">
                  {loc?.mission?.projet?.nom || loc?.mission?.projet?.code || '—'}
                </span>
                <span className="text-fg-subtle">›</span>
                <span>{loc?.mission?.ordreMission || '—'}</span>
                <span className="text-fg-subtle">›</span>
                <span className="font-semibold text-fg">{loc?.fokontany || loc?.nom || '—'}</span>
              </div>
              {geoLabel && <p className="text-xs text-fg-subtle mb-3">{geoLabel}</p>}
            </SidebarSection>

            <div className="border-t border-border my-2.5" />

            <SidebarSection icon={Beaker} iconClass="text-info" label={t('specimenDetail.methodeCollecte')}>
              {p.methode?.typeMethode ? (
                <div className="text-xs text-fg font-medium">
                  <span>{p.methode.typeMethode.nom}</span>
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

          {/* Conservation */}
          <Card padding="sm" level="secondary">
            <SidebarSection icon={FlaskConical} iconClass="text-purple-500" label={t('specimenDetail.conservation')}>
              <SidebarRow label={t('specimenDetail.solution')}>
                {p.solution?.nom || <span className="text-fg-subtle">—</span>}
              </SidebarRow>
              <SidebarRow label={t('specimenDetail.container')}>
                {p.container ? (
                  <span>
                    <span className="font-mono">{p.container.code}</span>
                    {p.position && (
                      <>
                        <span className="text-fg-subtle mx-1">|</span>
                        <span>{t('specimenDetail.position')} {p.position}</span>
                      </>
                    )}
                  </span>
                ) : <span className="text-fg-subtle">—</span>}
              </SidebarRow>
              <SidebarRow label={t('specimenDetail.date')}>
                {p.dateCollecte ? new Date(p.dateCollecte).toLocaleDateString(t('common.locale')) : <span className="text-fg-subtle">—</span>}
              </SidebarRow>
            </SidebarSection>
          </Card>


          <HistoriqueDeterminations endpoint={`/phlebotomes/${id}`} type="phlebotome" taxonomieId={p.taxonomieId}


            peutModifier={peutModifier} onSaved={(d) => setSpecimen(d.phlebotome)} />


          <HistoriqueDeplacements endpoint={`/phlebotomes/${id}`} cle={`${p.container?.id ?? ''}-${p.position ?? ''}`} />
        </aside>
      </div>
    </div>
  );
}
