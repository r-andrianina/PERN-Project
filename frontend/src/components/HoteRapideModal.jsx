// « + Nouvel hôte » — crée l'hôte sans quitter la saisie d'une tique
// (2026-12-02). Avant, un hôte absent obligeait à abandonner le formulaire,
// créer l'hôte ailleurs, puis tout ressaisir. L'hôte est rattaché à la méthode
// déjà choisie : c'est la seule que le serveur acceptera pour cette tique.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, PawPrint } from 'lucide-react';
import api from '../api/axios';
import FormField from './FormField';
import IdTerrainField from './IdTerrainField';
import { toast } from '../lib/toast';
import { useT } from '../lib/i18n';

/**
 * @param {object} props
 * @param {string|number} props.methodeId
 * @param {(hote) => void} props.onCreated  reçoit l'hôte créé, taxonomie incluse
 * @param {() => void}     props.onClose
 */
export default function HoteRapideModal({ methodeId, onCreated, onClose }) {
  const t = useT();
  const [taxos, setTaxos] = useState([]);
  const [form, setForm] = useState({ taxonomieHoteId: '', idTerrain: '', sexe: 'inconnu', especeLocale: '' });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.get('/dictionnaire/taxonomie-hotes', { params: { niveau: 'espece', actif: 'true' } })
      .then((r) => setTaxos(r.data.items || []))
      .catch(() => toast.error(t('nouveauSpecimen.loadRefsError')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = (e) => setForm((f) => ({ ...f, [e.target.name]: e.target.value }));

  // Imbriqué dans le formulaire de la tique : sans stopPropagation, le submit
  // remonterait et enregistrerait la tique.
  const submit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!form.taxonomieHoteId) { setError(t('nouvelHote.taxonomieRequired')); return; }
    setError(null);
    setLoading(true);
    try {
      const r = await api.post('/hotes', {
        methodeId:       parseInt(methodeId),
        taxonomieHoteId: parseInt(form.taxonomieHoteId),
        idTerrain:       form.idTerrain || null,
        especeLocale:    form.especeLocale || null,
        sexe:            form.sexe,
      });
      const taxo = taxos.find((x) => x.id === parseInt(form.taxonomieHoteId));
      toast.success(t('hoteRapide.created'));
      onCreated({ ...r.data.hote, taxonomieHote: r.data.hote.taxonomieHote ?? taxo });
    } catch (err) {
      setError(err.response?.data?.error || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  const taxoOptions = taxos.map((x) => ({
    value: x.id,
    label: `${x.parent ? `${x.parent.nom} ` : ''}${x.nom}${x.nomCommun ? ` (${x.nomCommun})` : ''}`,
  }));
  const sexeOptions = [{ value: 'M', label: t('sexe.M') }, { value: 'F', label: t('sexe.F') }, { value: 'inconnu', label: t('sexe.inconnu') }];

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-start justify-center p-4 overflow-y-auto">
      <form onSubmit={submit} className="bg-surface rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4 my-4 sm:mt-24">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-fg flex items-center gap-2">
            <PawPrint size={16} className="text-warning" /> {t('hoteRapide.title')}
          </h2>
          <button type="button" onClick={onClose} className="p-1 text-fg-subtle hover:text-fg" aria-label={t('common.close')}>
            <X size={18} />
          </button>
        </div>
        <p className="text-xs text-fg-subtle">{t('hoteRapide.hint')}</p>

        {error && <div className="p-3 bg-danger/10 border border-danger/20 rounded-xl text-xs text-danger">{error}</div>}

        <FormField label={t('nouvelHote.especeHoteRef')} name="taxonomieHoteId" type="select"
          value={form.taxonomieHoteId} onChange={change} options={taxoOptions} required />
        <IdTerrainField
          methodeId={methodeId}
          value={form.idTerrain}
          onChange={(v) => setForm((f) => ({ ...f, idTerrain: v }))}
          buildPreviewUrl={(id) => `/methodes/${id}/preview-hote-id`}
          label={t('nouvelHote.identifiantHote')}
          formatHint="HOTE_<AAAAMM>_<n>"
        />
        <div className="grid grid-cols-2 gap-3">
          <FormField label={t('nouvelHote.sexe')} name="sexe" type="select" value={form.sexe} onChange={change} options={sexeOptions} />
          <FormField label={t('nouvelHote.especeLocaleLabel')} name="especeLocale" value={form.especeLocale} onChange={change}
            placeholder={t('nouvelHote.especeLocalePlaceholder')} />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary">{t('common.cancel')}</button>
          <button type="submit" disabled={loading} className="btn-primary">{t('hoteRapide.submit')}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
