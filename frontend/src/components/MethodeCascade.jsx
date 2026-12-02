// Sélection en cascade : Ordre de mission → Localité → Méthode de collecte.
// Usage :
//   <MethodeCascade methodeId={form.methodeId} onChange={(id) => setForm({...form, methodeId: id})} error={errors.methodeId} />
//
// specimenType (2026-12-02) : ne propose que les missions, localités et
// méthodes où ce type de spécimen se collecte (cf. backend
// utils/methodesParSpecimen.js), avec une case pour tout afficher. La dernière
// mission et localité utilisées sont retenues sur le poste, par type.

import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import api from '../api/axios';
import { Select } from './ui';
import { toast } from '../lib/toast';
import { useT } from '../lib/i18n';
import { libelleMethode } from '../utils/methodeLabel';
import { libelleMission, lireDerniereSaisie, retenirDerniereSaisie } from '../utils/cascadeSaisie';

export default function MethodeCascade({ methodeId, onChange, onMissionChange, onMethodeObjectChange, error, specimenType }) {
  const t = useT();
  const [missions,  setMissions]  = useState([]);
  const [localites, setLocalites] = useState([]);
  const [methodes,  setMethodes]  = useState([]);

  const [missionId,  setMissionId]  = useState('');
  const [localiteId, setLocaliteId] = useState('');
  const [toutes,     setToutes]     = useState(false);

  // Filtre envoyé au serveur : seulement si un type est demandé et que
  // l'utilisateur n'a pas coché « toutes les missions ».
  const filtre = specimenType && !toutes ? { pourSpecimen: specimenType } : {};

  // Notifier le parent quand la mission change (pour ContainerSelector qui en a besoin)
  useEffect(() => {
    if (onMissionChange) onMissionChange(missionId || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missionId]);

  const chargerLocalites = async (id) => {
    const r = await api.get('/localites', { params: { missionId: id, ...filtre } });
    return (r.data.localites || []).slice().sort((a, b) => (a.nom || '').localeCompare(b.nom || ''));
  };
  const chargerMethodes = async (id) => {
    const r = await api.get('/methodes', { params: { localiteId: id, ...filtre } });
    return r.data.methodes || [];
  };

  // Méthode imposée à l'ouverture (?methodeId=… depuis une fiche hôte ou une
  // méthode) : on remonte sa localité et sa mission pour que les trois listes
  // l'affichent. Sans ça, l'id était bien dans le formulaire mais les listes
  // restaient vides — rien n'indiquait à quoi la saisie serait rattachée.
  const prerempli = useRef(false);
  const restaure  = useRef(Boolean(methodeId)); // pas de restauration si une méthode est imposée
  useEffect(() => {
    if (prerempli.current || !methodeId || missionId) return;
    prerempli.current = true;
    (async () => {
      try {
        const { data } = await api.get(`/methodes/${methodeId}`);
        const loc = data.methode?.localite;
        if (!loc?.mission?.id) return;
        const [locs, liste] = await Promise.all([chargerLocalites(loc.mission.id), chargerMethodes(loc.id)]);
        setMissionId(String(loc.mission.id));
        setLocalites(locs);
        setLocaliteId(String(loc.id));
        setMethodes(liste);
        if (onMethodeObjectChange) {
          onMethodeObjectChange(liste.find((m) => String(m.id) === String(methodeId)) || null);
        }
      } catch {
        // Méthode inaccessible ou supprimée : on repart d'une cascade vide.
        onChange('');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [methodeId]);

  // Quand la mission change → charger ses localités, réinitialiser la suite
  const handleMissionChange = async (id, { retenir = true, localite = null } = {}) => {
    setMissionId(id);
    setLocaliteId('');
    setMethodes([]);
    onChange('');
    if (onMethodeObjectChange) onMethodeObjectChange(null);
    if (retenir) retenirDerniereSaisie(specimenType, { missionId: id, localiteId: '' });

    if (!id) { setLocalites([]); return; }
    try {
      const locs = await chargerLocalites(id);
      setLocalites(locs);
      if (localite && locs.some((l) => String(l.id) === localite)) {
        await handleLocaliteChange(localite, { retenir: false, mission: id });
      }
    } catch {
      setLocalites([]);
      toast.error(t('methodeCascade.loadLocalitesError'));
    }
  };

  // Quand la localité change → charger ses méthodes, réinitialiser la méthode
  const handleLocaliteChange = async (id, { retenir = true, mission = missionId } = {}) => {
    setLocaliteId(id);
    onChange('');
    if (onMethodeObjectChange) onMethodeObjectChange(null);
    if (retenir) retenirDerniereSaisie(specimenType, { missionId: mission, localiteId: id });

    if (!id) { setMethodes([]); return; }
    try {
      setMethodes(await chargerMethodes(id));
    } catch {
      setMethodes([]);
      toast.error(t('methodeCascade.loadMethodesError'));
    }
  };

  const handleMethodeChange = (id) => {
    onChange(id);
    if (onMethodeObjectChange) {
      onMethodeObjectChange(methodes.find((m) => String(m.id) === String(id)) || null);
    }
  };

  // Missions : rechargées quand on coche / décoche « toutes ».
  useEffect(() => {
    let actif = true;
    api.get('/missions', { params: filtre })
      .then(async (r) => {
        if (!actif) return;
        const liste = r.data.missions || [];
        setMissions(liste);

        // Reprise de la dernière saisie sur ce poste (une seule fois).
        if (restaure.current) return;
        restaure.current = true;
        const derniere = lireDerniereSaisie(specimenType);
        if (!derniere?.missionId || !liste.some((m) => String(m.id) === derniere.missionId)) return;
        await handleMissionChange(derniere.missionId, { retenir: false, localite: derniere.localiteId });
      })
      .catch(() => toast.error(t('methodeCascade.loadMissionsError')));
    return () => { actif = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toutes]);

  // Une mission imposée (méthode préremplie) absente de la liste filtrée :
  // on affiche toutes les missions plutôt qu'un champ vide.
  useEffect(() => {
    if (specimenType && !toutes && missionId && missions.length && !missions.some((m) => String(m.id) === String(missionId))) {
      setToutes(true);
    }
  }, [missions, missionId, specimenType, toutes]);

  return (
    <div className="space-y-3">
      {/* Ligne de breadcrumb visuel */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs text-fg-subtle">
          <span className={missionId  ? 'text-primary font-medium' : ''}>{t('methodeCascade.mission')}</span>
          <ChevronRight size={12} />
          <span className={localiteId ? 'text-primary font-medium' : ''}>{t('methodeCascade.locality')}</span>
          <ChevronRight size={12} />
          <span className={methodeId  ? 'text-primary font-medium' : ''}>{t('methodeCascade.method')}</span>
        </div>
        {specimenType && (
          <label className="flex items-center gap-1.5 text-xs text-fg-muted cursor-pointer select-none">
            <input type="checkbox" checked={toutes} onChange={(e) => setToutes(e.target.checked)}
              className="rounded border-border-strong text-primary focus:ring-primary/30" />
            {t('methodeCascade.toutesMissions')}
          </label>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* 1. Ordre de mission */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-fg-muted tracking-wide">
            {t('methodeCascade.missionOrder')} <span className="text-red-400">*</span>
          </label>
          <Select
            value={missionId}
            onChange={(id) => handleMissionChange(id)}
            options={[
              { value: '', label: `— ${t('common.select')} —` },
              ...missions.map((m) => ({ value: m.id, label: libelleMission(m, t('common.locale')) })),
            ]}
          />
          {specimenType && !toutes && missions.length === 0 && (
            <p className="text-xs text-amber-500">{t('methodeCascade.aucuneMissionType')}</p>
          )}
        </div>

        {/* 2. Localité */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-fg-muted tracking-wide">
            {t('methodeCascade.locality')} <span className="text-red-400">*</span>
          </label>
          <Select
            value={localiteId}
            onChange={(id) => handleLocaliteChange(id)}
            disabled={!missionId}
            options={[
              { value: '', label: `— ${t('common.select')} —` },
              ...localites.map((l) => ({
                value: l.id,
                label: `${l.nom}${l.region ? ` — ${l.region}` : ''}`,
              })),
            ]}
          />
          {missionId && localites.length === 0 && (
            <p className="text-xs text-amber-500">{t('methodeCascade.noLocality')}</p>
          )}
        </div>

        {/* 3. Méthode de collecte */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-fg-muted tracking-wide">
            {t('methodeCascade.method')} <span className="text-red-400">*</span>
          </label>
          <Select
            value={methodeId}
            onChange={handleMethodeChange}
            disabled={!localiteId}
            error={!!error}
            options={[
              { value: '', label: `— ${t('common.select')} —` },
              ...methodes.map((m) => ({
                value: m.id,
                // Étiquetée par le RELEVÉ, comme partout ailleurs dans
                // l'application (cf. utils/methodeLabel.js). Elle portait la
                // date de POSE, soit un jour d'écart avec le champ « date de
                // collecte » affiché juste en dessous sur le même formulaire.
                label: libelleMethode(m, t('common.locale'), `${t('methodeCascade.methodFallback')} #${m.id}`),
              })),
            ]}
          />
          {localiteId && methodes.length === 0 && (
            <p className="text-xs text-amber-500">{t('methodeCascade.noMethod')}</p>
          )}
          {error && (
            <p className="text-xs text-red-500">{error}</p>
          )}
        </div>
      </div>
    </div>
  );
}
