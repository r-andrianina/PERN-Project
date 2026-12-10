import { useRef, useState } from 'react';
import { MapPin, Unlock } from 'lucide-react';
import FormField from './FormField';
import MapPicker from './MapPicker';
import { useApiQuery, useApiQueries } from '../hooks';
import { useT, interpolate } from '../lib/i18n';
import { normaliserCoord, erreurCoord } from '../lib/coordonnees';

// Palette qualitative fixe — assignation stable par hash du code de type
// (ex: "CDC", "BG", "HLC"...) pour que la couleur d'un type reste la même
// partout, sans dépendre d'un champ "couleur" en base (qui n'existe pas).
const PALETTE = [
  '#ef4444', '#f59e0b', '#84cc16', '#10b981', '#06b6d4',
  '#3b82f6', '#8b5cf6', '#d946ef', '#ec4899', '#f43f5e',
  '#14b8a6', '#6366f1', '#a3a318', '#0ea5e9',
];
const colorForCode = (code) => {
  if (!code) return '#6b7280';
  let hash = 0;
  for (let i = 0; i < code.length; i++) hash = (hash * 31 + code.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length];
};

// Champs Méthode de collecte communs à MissionDetail.jsx (méthode déjà
// persistée, rattachée à une localité existante) et à NouvelleMission.jsx
// (méthode brouillon, en mémoire, tant que la mission n'est pas créée).
// Ne gère ni la soumission API ni le chrome de modale — juste les champs.
//
// value attendu : { typeMethodeId, numero, typeHabitatId, typeEnvironnementId,
//                    interieurExterieur, dateReleve, notes,
//                    latitude, longitude, altitudeM }
// localiteCoords (optionnel) : { latitude, longitude, altitudeM } de la
//   localité parente, utilisées comme position par défaut de la carte et
//   comme fallback (affichage + pièges existants) tant que le piège n'a pas
//   sa propre position.
// excludeMethodeId (optionnel) : id de la méthode en cours d'édition, pour ne
//   pas la superposer sur elle-même dans la carte des pièges existants.
export default function MethodeFieldsForm({ value, onChange, localiteCoords, excludeMethodeId }) {
  const t = useT();
  const INTERIEUR_EXTERIEUR_OPTIONS = [
    { value: 'interieur', label: t('methodeForm.interieur') },
    { value: 'exterieur', label: t('methodeForm.exterieur') },
  ];
  const { results, loading: loadingRefs } = useApiQueries([
    { url: '/dictionnaire/types-methode',       params: { actif: 'true' }, key: 'typesMethode', select: (r) => r.items ?? [] },
    { url: '/dictionnaire/types-habitat',       params: { actif: 'true' }, key: 'typesHabitat', select: (r) => r.items ?? [] },
    { url: '/dictionnaire/types-environnement', params: { actif: 'true' }, key: 'typesEnv',     select: (r) => r.items ?? [] },
  ]);
  const typesMethode = results.typesMethode ?? [];
  const typesHabitat = results.typesHabitat ?? [];
  const typesEnv     = results.typesEnv     ?? [];

  const { data: existingMethodes } = useApiQuery('/methodes', { select: (r) => r.methodes ?? [] });

  const [mapOpen, setMapOpen] = useState(!!(value.latitude && value.longitude));
  const [altitudeLoading, setAltitudeLoading] = useState(false);

  const typeMethodeOptions = typesMethode.map((t) => ({ value: t.id, label: t.nom, keywords: t.code }));
  const typeHabitatOptions = typesHabitat.map((t) => ({ value: t.id, label: t.nom }));
  const typeEnvOptions     = typesEnv.map((t)     => ({ value: t.id, label: t.nom }));

  const selectedType = typesMethode.find((t) => t.id === parseInt(value.typeMethodeId));
  const identifiant  = selectedType ? `${selectedType.code}_${value.numero || 1}` : null;

  // Protocoles horodatés (ex: HLC) : une nuit = une méthode (datePose/dateReleve
  // ne portent qu'une seule fenêtre), donc plusieurs nuits pour le même capteur
  // veulent dire plusieurs méthodes réutilisant le même numéro.
  const numeroHint = [
    identifiant ? `${t('methodeForm.identifiantPrefix')} ${identifiant}` : null,
    selectedType?.requiresTrancheHoraire ? t('methodeForm.numeroCapteurHint') : null,
  ].filter(Boolean).join(' — ') || undefined;

  const set = (patch) => onChange(patch);

  // Une seule date se saisit (2026-12-10) : la date de collecte. La pose en
  // découle côté serveur selon le type (veille pour un piège de nuit).
  const veille = (() => {
    if (!value.dateReleve) return null;
    const d = new Date(`${value.dateReleve.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return null;
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toLocaleDateString(t('common.locale'), { timeZone: 'UTC', day: 'numeric', month: 'long' });
  })();
  const dateHint = !value.dateReleve
    ? t('methodeForm.dateCollecteVide')
    : selectedType?.nocturne ? interpolate(t('methodeForm.poseVeille'), { date: veille })
    : selectedType ? t('methodeForm.poseJourMeme') : undefined;

  // Même mécanisme que LocaliteFieldsForm : altitude déduite de la position
  // via l'API d'élévation, silencieusement (l'utilisateur peut corriger à la main).
  const lookupAltitude = async (lat, lng) => {
    if (!lat || !lng) return;
    setAltitudeLoading(true);
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`);
      const data = await r.json();
      const elevation = data?.elevation?.[0];
      if (elevation !== undefined && elevation !== null) {
        set({ altitudeM: String(Math.round(elevation)) });
      }
    } catch {
      // silencieux — l'utilisateur peut saisir l'altitude manuellement
    } finally {
      setAltitudeLoading(false);
    }
  };

  // Position dont l'altitude a déjà été calculée : évite un appel à chaque
  // sortie de champ quand rien n'a changé.
  const dernierCalcul = useRef(null);

  const handleMapChange = (coords) => {
    set({ ...coords, altitudeM: '' });
    if (coords.latitude && coords.longitude) {
      dernierCalcul.current = `${coords.latitude},${coords.longitude}`;
      lookupAltitude(coords.latitude, coords.longitude);
    }
  };

  // Saisie manuelle : altitude recalculée en quittant le champ, une fois les
  // deux coordonnées valides et seulement si la position a changé.
  const altitudeSiNouvellePosition = () => {
    const { latitude: lat, longitude: lng } = value;
    if (!lat || !lng || erreurCoord(lat, 90) || erreurCoord(lng, 180)) return;
    const cle = `${lat},${lng}`;
    if (cle === dernierCalcul.current) return;
    dernierCalcul.current = cle;
    lookupAltitude(lat, lng);
  };

  // Pièges existants superposés sur la carte, colorés par type — inspiré de
  // la superposition des localités existantes (LocaliteFieldsForm).
  const existingPoints = (existingMethodes || [])
    .filter((m) => m.id !== excludeMethodeId)
    .map((m) => {
      const lat = m.latitude ?? m.localite?.latitude;
      const lng = m.longitude ?? m.localite?.longitude;
      const alt = m.altitudeM ?? m.localite?.altitudeM;
      const code = m.typeMethode?.code;
      const ident = code ? `${code}_${m.numero}` : `#${m.id}`;
      return {
        id: m.id,
        latitude: lat, longitude: lng, altitudeM: alt,
        color: colorForCode(code),
        tooltip: `${ident} — ${m.localite?.nom ?? ''}`.trim(),
        typeMethodeId:       m.typeMethode?.id ?? '',
        typeHabitatId:       m.typeHabitat?.id ?? '',
        typeEnvironnementId: m.typeEnvironnement?.id ?? '',
        interieurExterieur:  m.interieurExterieur ?? '',
        code, nom: ident,
      };
    })
    .filter((p) => p.latitude != null && p.longitude != null);

  const legendTypes = [...new Map(
    existingPoints.filter((p) => p.code).map((p) => [p.code, p.color])
  ).entries()];

  const handleSelectExisting = (point) => {
    set({
      typeMethodeId:       point.typeMethodeId ? String(point.typeMethodeId) : value.typeMethodeId,
      typeHabitatId:       point.typeHabitatId ? String(point.typeHabitatId) : value.typeHabitatId,
      typeEnvironnementId: point.typeEnvironnementId ? String(point.typeEnvironnementId) : value.typeEnvironnementId,
      interieurExterieur:  point.interieurExterieur || value.interieurExterieur,
      latitude:  String(point.latitude),
      longitude: String(point.longitude),
      altitudeM: point.altitudeM != null ? String(point.altitudeM) : value.altitudeM,
    });
    setMapOpen(true);
  };

  const mapLat = value.latitude  || localiteCoords?.latitude  || undefined;
  const mapLng = value.longitude || localiteCoords?.longitude || undefined;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormField label={t('methodeForm.typeMethode')} name="typeMethodeId" type="select"
          value={value.typeMethodeId} onChange={(e) => set({ typeMethodeId: e.target.value })}
          options={typeMethodeOptions} required disabled={loadingRefs}
          hint={t('methodeForm.typeMethodeHint')} />
        <FormField label={t('methodeForm.numero')} name="numero" type="number"
          value={value.numero} onChange={(e) => set({ numero: e.target.value })}
          hint={numeroHint} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <FormField label={t('methodeForm.typeHabitat')} name="typeHabitatId" type="select"
          value={value.typeHabitatId} onChange={(e) => set({ typeHabitatId: e.target.value })}
          options={typeHabitatOptions} disabled={loadingRefs} />
        <FormField label={t('methodeForm.typeEnvironnement')} name="typeEnvironnementId" type="select"
          value={value.typeEnvironnementId} onChange={(e) => set({ typeEnvironnementId: e.target.value })}
          options={typeEnvOptions} disabled={loadingRefs} />
        <FormField label={t('methodeForm.interieurExterieur')} name="interieurExterieur" type="select"
          value={value.interieurExterieur} onChange={(e) => set({ interieurExterieur: e.target.value })}
          options={INTERIEUR_EXTERIEUR_OPTIONS} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <FormField label={t('methodeForm.dateCollecte')} name="dateReleve" type="date"
          value={value.dateReleve ? value.dateReleve.slice(0, 10) : ''}
          onChange={(e) => set({ dateReleve: e.target.value })} hint={dateHint} />
      </div>

      <FormField label={t('common.notes')} name="notes" type="textarea"
        value={value.notes} onChange={(e) => set({ notes: e.target.value })}
        placeholder={t('methodeForm.notesPlaceholder')} />

      <div>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs font-semibold text-fg-muted tracking-wide">
            {t('methodeForm.trapLocation')}
          </p>
          {!mapOpen ? (
            <button
              type="button"
              onClick={() => setMapOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 hover:text-primary-700"
            >
              <Unlock size={11} /> {t('methodeForm.specifyPosition')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => { setMapOpen(false); set({ latitude: '', longitude: '', altitudeM: '' }); }}
              className="text-xs font-medium text-fg-subtle hover:text-fg"
            >
              {t('methodeForm.useLocalityPosition')}
            </button>
          )}
        </div>

        {mapOpen ? (
          <>
            {legendTypes.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-2 text-2xs text-fg-subtle">
                <span className="flex items-center gap-1 font-medium"><MapPin size={10} /> {t('methodeForm.existingTraps')}</span>
                {legendTypes.map(([code, color]) => (
                  <span key={code} className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full inline-block" style={{ background: color }} />
                    {code}
                  </span>
                ))}
              </div>
            )}
            <div className="h-64 rounded-xl overflow-hidden border border-border">
              <MapPicker
                latitude={mapLat}
                longitude={mapLng}
                onChange={handleMapChange}
                existingPoints={existingPoints}
                onSelectExisting={handleSelectExisting}
                height="100%"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
              {/* Saisie directe OU clic sur la carte : relevé GPS lu sur un
                  appareil, coordonnées dictées par l'équipe terrain… La carte
                  suit la saisie dès que la valeur est complète. */}
              <FormField label={t('localiteForm.latitude')} name="latitude"
                value={value.latitude} onChange={(e) => set({ latitude: normaliserCoord(e.target.value) })}
                onBlur={altitudeSiNouvellePosition}
                placeholder="-18.9137"
                error={erreurCoord(value.latitude, 90) ? t('methodeForm.latitudeInvalid') : undefined} />
              <FormField label={t('localiteForm.longitude')} name="longitude"
                value={value.longitude} onChange={(e) => set({ longitude: normaliserCoord(e.target.value) })}
                onBlur={altitudeSiNouvellePosition}
                placeholder="47.5361"
                error={erreurCoord(value.longitude, 180) ? t('methodeForm.longitudeInvalid') : undefined} />
              <FormField label={t('localiteForm.altitude')} name="altitudeM" type="number"
                value={value.altitudeM} onChange={(e) => set({ altitudeM: e.target.value })}
                placeholder={altitudeLoading ? t('localiteForm.altitudeComputing') : '—'} disabled={altitudeLoading} />
            </div>
          </>
        ) : (
          <div className="text-xs text-fg-subtle italic">
            <p>{t('methodeForm.inheritsPosition')}</p>
            {localiteCoords?.latitude != null && localiteCoords?.longitude != null && (
              <p className="font-mono not-italic mt-1">
                {localiteCoords.latitude}, {localiteCoords.longitude}
                {localiteCoords.altitudeM != null && ` · ${Math.round(localiteCoords.altitudeM)} m`}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
