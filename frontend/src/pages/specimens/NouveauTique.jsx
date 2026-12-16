import { useState, useEffect, useRef } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { useEspecesTaxonomie } from '../../hooks/useEspecesTaxonomie';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import { ChevronLeft, Microscope, FlaskConical, FileText, PawPrint, Check, Loader2, Info, Tag, Plus, AlertTriangle, ListPlus } from 'lucide-react';
import api from '../../api/axios';
import { toast } from '../../lib/toast';
import FormField from '../../components/FormField';
import MethodeCascade from '../../components/MethodeCascade';
import DateCollecteField from '../../components/DateCollecteField';
import IdTerrainField from '../../components/IdTerrainField';
import ContainerSelector from '../../components/ContainerSelector';
import HoteRapideModal from '../../components/HoteRapideModal';
import { Card } from '../../components/ui';
import SpecimenIcon from '../../components/SpecimenIcon';
import { STADE_OPTIONS_TIQUE, formatStade } from '../../utils/stade';
import { GORGEMENT_OPTIONS_TIQUE, formatGorgementTique } from '../../utils/gorgement';
import { reglesTique, optionsPartiesCorps, modeHote, libelleHote } from '../../utils/tique';
import { useT, interpolate } from '../../lib/i18n';
import ChampsProvenance from '../../components/identification/ChampsProvenance';
import { PROVENANCE_VIDE } from '../../components/identification/methodesIdentification';

// Champs propres à UN tube : vidés après « Enregistrer et saisir le suivant ».
// Le reste (méthode, hôte, boîte, solution, date) est commun à la série.
const CHAMPS_DU_TUBE = {
  taxonomieId: '', idTerrain: '', nombre: '1', sexe: 'inconnu', stade: '', gorge: 'NC',
  partieCorpsHote: '', position: '', notes: '',
};

export default function NouveauTique() {
  const t = useT();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [provenance, setProvenance] = useState(PROVENANCE_VIDE);
  const [form, setForm] = useState(() => ({
    ...CHAMPS_DU_TUBE,
    // ?methodeId=…&hoteId=… : arrivée depuis la fiche d'un hôte.
    methodeId: searchParams.get('methodeId') || '',
    hoteId:    searchParams.get('hoteId') || '',
    solutionId: '', containerId: '', insertMode: 'single', dateCollecte: '',
  }));
  const [missionId, setMissionId] = useState(null);
  const [selectedMethode, setSelectedMethode] = useState(null);
  const [hotes,      setHotes]      = useState([]);
  const [solutions,  setSolutions]  = useState([]);
  const [isLoading,  setIsLoading]  = useState(false);
  const [errors,     setErrors]     = useState({});
  const [isDirty,    setIsDirty]    = useState(false);
  const [hoteModal,  setHoteModal]  = useState(false);
  const [sansHoteOuvert, setSansHoteOuvert] = useState(false);
  const [serie,      setSerie]      = useState([]); // identifiants enregistrés dans la série
  const [actualisation, setActualisation] = useState(0);
  const enchainer = useRef(false);

  // Garde contre la perte d'une saisie en cours. Elle n'existait que sur
  // NouveauMoustique : les trois autres formulaires laissaient partir une
  // fiche a moitie remplie sans un mot.
  const desarmerGarde = useUnsavedChanges(isDirty);
  const { chercherEspeces, optionTaxonomie } = useEspecesTaxonomie('tique', form.taxonomieId);

  useEffect(() => {
    api.get('/dictionnaire/solutions-conservation', { params: { actif: 'true' } })
      .then((sRes) => setSolutions(sRes.data.items || []))
      .catch(() => toast.error(t('nouveauSpecimen.loadRefsError')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hôtes de la méthode choisie seulement (2026-12-02). La liste chargeait
  // TOUS les hôtes accessibles : des centaines après un import, sans rapport
  // avec la collecte en cours — et le serveur refuse désormais les autres.
  useEffect(() => {
    if (!form.methodeId) { setHotes([]); return; }
    let actif = true;
    api.get('/hotes', { params: { methodeId: form.methodeId } })
      .then((r) => {
        if (!actif) return;
        const liste = r.data.hotes || [];
        setHotes(liste);
        setForm((f) => (f.hoteId && !liste.some((h) => String(h.id) === String(f.hoteId)) ? { ...f, hoteId: '' } : f));
      })
      .catch(() => actif && setHotes([]));
    return () => { actif = false; };
  }, [form.methodeId]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setErrors((er) => ({ ...er, [name]: null }));
    setIsDirty(true);
    setForm((f) => ({ ...f, [name]: type === 'checkbox' ? checked : value }));
  };

  // ── Règles biologiques communes à la modification (utils/tique.js) ──
  const regles = reglesTique(form);

  useEffect(() => {
    if (regles.sexeBloque && form.sexe !== 'inconnu') setForm((f) => ({ ...f, sexe: 'inconnu' }));
  }, [regles.sexeBloque, form.sexe]);

  const mode = modeHote(selectedMethode);
  const sectionHoteRepliee = mode === 'sans' && !sansHoteOuvert && !form.hoteId;

  const validate = () => {
    const errs = {};
    if (!form.methodeId)   errs.methodeId   = t('nouveauSpecimen.methodeRequired');
    if (!form.taxonomieId) errs.taxonomieId = t('nouveauSpecimen.taxonomieRequired');
    if (!form.nombre || parseInt(form.nombre) < 1) errs.nombre = t('nouveauSpecimen.nombreInvalide');
    if (form.containerId && !form.position && form.insertMode !== 'split') {
      errs.position = t('nouveauSpecimen.positionRequired');
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const suivant = enchainer.current;
    enchainer.current = false;
    if (!validate()) return;
    setIsLoading(true);
    try {
      const r = await api.post('/tiques', {
        ...form,
        sexe:         regles.sexe,
        methodeId:    parseInt(form.methodeId),
        hoteId:       form.hoteId ? parseInt(form.hoteId) : null,
        taxonomieId:  parseInt(form.taxonomieId),
        ...provenance,
        solutionId:   form.solutionId  ? parseInt(form.solutionId)  : null,
        containerId:  form.containerId ? parseInt(form.containerId) : null,
        position:     form.position    || null,
        partieCorpsHote: form.partieCorpsHote || null,
        nombre:       parseInt(form.nombre),
        dateCollecte: form.dateCollecte || null,
      });
      if (suivant) {
        // Même hôte, même méthode, même boîte : seul le tube change.
        const id = r.data?.tique?.idTerrain ?? r.data?.item?.idTerrain ?? form.idTerrain;
        setSerie((s) => [...s, id || '—']);
        setForm((f) => ({ ...f, ...CHAMPS_DU_TUBE }));
        setErrors({});
        setIsDirty(false);
        setActualisation((n) => n + 1);
        toast.success(interpolate(t('nouveauTique.enregistreeSuivante'), { id: id || '' }));
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      // Désarmement SYNCHRONE avant de quitter : setIsDirty(false) est une
      // mise à jour d'état, elle ne serait pas encore appliquée quand useBlocker
      // évalue la navigation — la garde se déclenchait donc APRÈS un
      // enregistrement réussi (corrigé le 2026-09-21).
      desarmerGarde();
      navigate('/specimens/tiques');
    } catch (err) {
      setErrors({ submit: err.response?.data?.error || t('nouveauSpecimen.creationError') });
    } finally {
      setIsLoading(false);
    }
  };

  const hoteOptions = hotes.map((h) => ({ value: h.id, label: libelleHote(h, t('nouveauTique.hoteFallback')) }));
  const solutionOptions  = solutions.map(s => ({ value: s.id, label: `${s.nom}${s.temperature ? ' (' + s.temperature + ')' : ''}` }));
  const sexeOptions    = [{ value:'M', label: t('sexe.M') }, { value:'F', label: t('sexe.F') }, { value:'inconnu', label: t('sexe.inconnu') }];

  // L'aperçu affichait l'espèce depuis la liste préchargée ; elle vient
  // maintenant de la même résolution par id que le sélecteur.
  const selectedTaxo = optionTaxonomie;
  const selectedHote = hotes.find((h) => h.id === parseInt(form.hoteId));

  return (
    <div className="space-y-5">
      <Link to="/specimens/tiques" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg transition-colors">
        <ChevronLeft size={16} /> {t('dashboard.tiques')}
      </Link>

      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 xl:grid-cols-[1fr,280px] gap-5 items-start">
          <div className="space-y-5">
            {errors.submit && (
              <div className="p-4 bg-danger/10 border border-danger/20 rounded-2xl text-sm text-danger">{errors.submit}</div>
            )}

            {serie.length > 0 && (
              <div className="p-3 bg-success/10 border border-success/20 rounded-2xl text-xs text-success flex flex-wrap items-center gap-x-2 gap-y-1">
                <Check size={13} />
                <span className="font-semibold">{interpolate(t('nouveauTique.serieCompteur'), { n: serie.length })}</span>
                <span className="font-mono text-fg-muted">{serie.slice(-8).join(' · ')}{serie.length > 8 ? ' …' : ''}</span>
              </div>
            )}

        <div className="card p-6">
          <h2 className="section-title">
            <SpecimenIcon type="tique" size={18} />
            {t('nouveauSpecimen.identification')}
          </h2>
          <div className="space-y-4">
            <MethodeCascade
              specimenType="tique"
              methodeId={form.methodeId}
              onChange={(id) => { setErrors((e) => ({ ...e, methodeId: null })); setForm((f) => ({ ...f, methodeId: id, hoteId: '', containerId: '', position: '' })); }}
              onMissionChange={setMissionId}
              onMethodeObjectChange={setSelectedMethode}
              error={errors.methodeId}
            />
            <IdTerrainField
              methodeId={form.methodeId}
              value={form.idTerrain}
              onChange={(v) => setForm((f) => ({ ...f, idTerrain: v }))}
              error={errors.idTerrain}
              actualisation={actualisation}
            />
            <FormField label={t('nouveauSpecimen.genreEspece')} name="taxonomieId" type="select"
              value={form.taxonomieId} onChange={handleChange}
              loadOptions={chercherEspeces} selectedOption={optionTaxonomie}
              required error={errors.taxonomieId} />
          </div>
          <div className="mt-4">
            <ChampsProvenance valeurs={provenance} onChange={(v) => { setProvenance(v); setIsDirty(true); }} />
          </div>
        </div>

        <div className="card p-6">
          <h2 className="section-title">
            <PawPrint size={17} className="text-amber-500" />
            {t('nouveauTique.hoteAssocie')}
            {mode === 'sur' && (
              <span className="ml-2 text-2xs font-medium normal-case px-2 py-0.5 rounded-full bg-warning/10 text-warning">
                {t('nouveauTique.modeSur')}
              </span>
            )}
          </h2>

          {sectionHoteRepliee ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted">
              <span className="flex items-start gap-2"><Info size={13} className="mt-0.5 flex-shrink-0 text-info" /> {t('nouveauTique.modeSans')}</span>
              <button type="button" onClick={() => setSansHoteOuvert(true)} className="btn-secondary text-xs">
                {t('nouveauTique.modeSansAjouter')}
              </button>
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2 space-y-1.5">
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <FormField label={t('nouveauTique.hote')} name="hoteId" type="select"
                    value={form.hoteId} onChange={handleChange} options={hoteOptions}
                    disabled={!form.methodeId}
                    hint={!form.methodeId
                      ? t('nouveauTique.hoteChoisirMethode')
                      : hotes.length === 0 ? t('nouveauTique.hoteAucun') : t('nouveauTique.hoteHint')} />
                </div>
                <button type="button" onClick={() => setHoteModal(true)} disabled={!form.methodeId}
                  className="btn-secondary text-xs mb-6 whitespace-nowrap" title={t('hoteRapide.title')}>
                  <Plus size={13} /> {t('nouveauTique.nouvelHote')}
                </button>
              </div>
            </div>
            <FormField label={t('nouveauTique.partieCorps')} name="partieCorpsHote" type="select"
              value={form.partieCorpsHote} onChange={handleChange} options={optionsPartiesCorps(t, form.partieCorpsHote)}
              disabled={!form.hoteId && mode !== 'sur'} />
          </div>
          )}
        </div>

        {/* Morphologie — Stade AVANT Sexe + cascade */}
        <div className="card p-6">
          <h2 className="section-title">
            <Microscope size={17} className="text-blue-500" />
            {t('nouveauSpecimen.morphologie')}
          </h2>

          {regles.sexeBloque && (
            <div className="mb-4 p-3 bg-info/10 border border-info/20 rounded-xl flex items-start gap-2 text-xs text-info">
              <Info size={13} className="mt-0.5 flex-shrink-0" />
              <span>{t('nouveauSpecimen.stadePrefix')} <strong>{formatStade(form.stade)}</strong>, {t('nouveauTique.stadeImmatureHint')}</span>
            </div>
          )}
          {regles.maleGorge && (
            <div className="mb-4 p-3 bg-warning/10 border border-warning/20 rounded-xl flex items-start gap-2 text-xs text-warning">
              <AlertTriangle size={13} className="mt-0.5 flex-shrink-0" />
              <span>{t('nouveauTique.maleGorgeAvertissement')}</span>
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <FormField label={t('nouveauSpecimen.nombre')} name="nombre" type="number" value={form.nombre} onChange={handleChange} required error={errors.nombre} />
            <FormField label={t('nouveauSpecimen.stade')} name="stade" type="select" value={form.stade} onChange={handleChange} options={STADE_OPTIONS_TIQUE} />
            <FormField label={t('nouveauSpecimen.sexe')} name="sexe" type="select"
              value={regles.sexe} onChange={handleChange}
              options={sexeOptions} disabled={regles.sexeBloque}
              hint={regles.sexeBloque ? t('nouveauTique.sexeIndeterminable') : undefined} />
            <FormField label={t('nouveauSpecimen.statutSanguin')} name="gorge" type="select"
              value={form.gorge} onChange={handleChange}
              options={GORGEMENT_OPTIONS_TIQUE} />
          </div>
        </div>

        {/* Conservation */}
        <div className="card p-6">
          <h2 className="section-title">
            <FlaskConical size={17} className="text-purple-500" />
            {t('nouveauSpecimen.conservation')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
            <FormField label={t('nouveauSpecimen.solutionConservation')} name="solutionId" type="select" value={form.solutionId} onChange={handleChange} options={solutionOptions} />
            <DateCollecteField methode={selectedMethode} value={form.dateCollecte} onChange={handleChange} />
          </div>
          <ContainerSelector
            missionId={missionId}
            value={{ containerId: form.containerId, position: form.position, insertMode: form.insertMode }}
            onChange={({ containerId, position, insertMode }) =>
              setForm((f) => ({ ...f, containerId, position, insertMode }))}
            nombre={parseInt(form.nombre) || 1}
            error={errors.position}
            types={['BOITE']}
          />
        </div>

        <div className="card p-6">
          <h2 className="section-title">
            <FileText size={17} className="text-gray-400" />
            {t('nouveauSpecimen.notesObservations')}
          </h2>
          <FormField name="notes" type="textarea" value={form.notes} onChange={handleChange}
            placeholder={t('nouveauSpecimen.notesPlaceholder')} />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link to="/specimens/tiques" className="btn-secondary">{serie.length ? t('nouveauTique.terminer') : t('common.cancel')}</Link>
          <button type="submit" disabled={isLoading} className="btn-secondary"
            onClick={() => { enchainer.current = true; }} title={t('nouveauTique.saveEtSuivantHint')}>
            <ListPlus size={15} /> {t('nouveauTique.saveEtSuivant')}
          </button>
          <button type="submit" disabled={isLoading} className="btn-primary"
            onClick={() => { enchainer.current = false; }}>
            {isLoading ? <><Loader2 size={15} className="animate-spin" /> {t('nouveauSpecimen.saving')}</> : <><Check size={15} /> {t('nouveauTique.saveTique')}</>}
          </button>
        </div>

          </div>{/* fin formulaire */}

          {/* ═══ Sidebar ═══ */}
          <aside className="space-y-4 xl:sticky xl:top-4 self-start">
            <Card padding="sm" tone="primary">
              <div className="flex items-center gap-2 mb-3">
                <SpecimenIcon type="tique" size={22} />
                <p className="text-xs font-semibold text-fg uppercase tracking-wider">{t('nouveauSpecimen.preview')}</p>
              </div>
              <div className="space-y-2.5">
                <div>
                  <p className="text-2xs text-fg-subtle uppercase tracking-wider mb-0.5">{t('nouveauSpecimen.espece')}</p>
                  {selectedTaxo ? (
                    <p className="text-sm font-semibold italic text-specimen-tique">
                      {selectedTaxo.label}
                    </p>
                  ) : <p className="text-xs text-fg-subtle italic">{t('nouveauSpecimen.toSelect')}</p>}
                </div>
                {form.idTerrain && (
                  <div>
                    <p className="text-2xs text-fg-subtle uppercase tracking-wider mb-0.5 flex items-center gap-1"><Tag size={9} /> {t('nouveauSpecimen.idTerrain')}</p>
                    <p className="text-sm font-mono font-bold text-primary">{form.idTerrain}</p>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div><p className="text-fg-subtle mb-0.5">{t('nouveauSpecimen.nombre')}</p><p className="font-semibold text-fg">{form.nombre || '—'}</p></div>
                  <div><p className="text-fg-subtle mb-0.5">{t('nouveauSpecimen.sexe')}</p><p className="font-semibold text-fg capitalize">{regles.sexe === 'inconnu' ? '—' : regles.sexe === 'M' ? t('sexe.M') : t('sexe.F')}</p></div>
                  {form.stade && <div><p className="text-fg-subtle mb-0.5">{t('nouveauSpecimen.stade')}</p><p className="font-semibold text-fg">{formatStade(form.stade)}</p></div>}
                </div>
                {['G', 'PG'].includes(form.gorge) && <p className="text-xs text-danger font-medium">{t('nouveauSpecimen.statutSanguin')} : {formatGorgementTique(form.gorge)}</p>}
                {selectedHote && (
                  <div>
                    <p className="text-2xs text-fg-subtle uppercase tracking-wider mb-0.5">{t('nouveauTique.hoteLabel')}</p>
                    <p className="text-xs font-mono text-fg">{selectedHote.idTerrain}</p>
                    <p className="text-xs font-medium text-fg italic">{selectedHote.taxonomieHote?.nom}</p>
                    {form.partieCorpsHote && <p className="text-2xs text-fg-subtle">{form.partieCorpsHote}</p>}
                  </div>
                )}
              </div>
            </Card>

            <Card padding="sm">
              <p className="text-xs text-fg-muted space-y-1.5 leading-relaxed">
                <span className="block font-semibold text-fg mb-1">{t('nouveauSpecimen.tips')}</span>
                <span className="block">• {t('nouveauTique.helpTiqueTaxonomiePrefix')} <strong>{t('nouveauTique.helpTiqueTaxonomieWord')}</strong> {t('nouveauTique.helpTiqueTaxonomieSuffix')}</span>
                <span className="block">• {t('nouveauTique.helpSerie')}</span>
                <span className="block">• {t('nouveauTique.helpMaleAdultePrefix')} <strong>{t('nouveauTique.helpMaleAdulteWord')}</strong> {t('nouveauTique.helpMaleAdulteSuffix')}</span>
                <span className="block">• {t('nouveauTique.helpPartiePrefix')} <strong>{t('nouveauTique.helpPartieWord')}</strong> {t('nouveauTique.helpPartieSuffix')}</span>
              </p>
            </Card>
          </aside>
        </div>
      </form>

      {hoteModal && (
        <HoteRapideModal
          methodeId={form.methodeId}
          onClose={() => setHoteModal(false)}
          onCreated={(h) => {
            setHotes((l) => [h, ...l]);
            setForm((f) => ({ ...f, hoteId: String(h.id) }));
            setIsDirty(true);
            setHoteModal(false);
          }}
        />
      )}
    </div>
  );
}
