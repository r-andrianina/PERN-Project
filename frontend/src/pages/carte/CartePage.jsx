// frontend/src/pages/carte/CartePage.jsx
// Carte interactive des spécimens collectés.
// Utilise Leaflet vanilla (même pattern que MapPicker.jsx).
// 1 marqueur par méthode de collecte géolocalisée, filtré par RBAC.

import { useEffect, useRef, useState } from 'react';
import { Map, Layers, Info } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
// Regroupement des marqueurs (2026-09-17). Seule la feuille de base est
// importée : `MarkerCluster.Default.css` peindrait les pastilles vert/jaune/
// rouge du plugin, qui n'ont rien à voir avec les jetons de l'application et
// entreraient en collision avec le rouge « puce ». Les pastilles sont donc
// dessinées ici, avec les couleurs des types.
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import api from '../../api/axios';
import useAuthStore from '../../store/authStore';
import { canBypass, peut } from '../../lib/roles';
import { Spinner } from '../../components/ui';
import { createBaseLayer } from '../../lib/mapLayers';
import MapSearchBar from '../../components/MapSearchBar';
import { useT, interpolate } from '../../lib/i18n';

// ── Couleurs des types ────────────────────────────────────────
const getTypeCfg = (t) => ({
  moustique: { color: '#1D9E75', label: t('specimenTypes.moustique'), icon: '/icons/mosquito.png' },
  tique:     { color: '#f59e0b', label: t('specimenTypes.tique'),     icon: '/icons/tick.png'     },
  puce:      { color: '#ef4444', label: t('specimenTypes.puce'),      icon: '/icons/flea.png'     },
  phlebotome: { color: '#0ea5e9', label: t('specimenTypes.phlebotome'), icon: '/icons/sandfly.svg' },
  culicoide:  { color: '#d946ef', label: t('specimenTypes.culicoide'),  icon: '/icons/culicoides.svg' },
});

// ── Pastille d'un regroupement ────────────────────────────────
//
// Dessinée ici plutôt que reprise du plugin : ses pastilles par défaut sont
// vert / jaune / rouge selon la TAILLE du groupe, ce qui entrerait en conflit
// direct avec le code couleur des types (vert moustique, orange tique, rouge
// puce). Un gros groupe de moustiques apparaîtrait en rouge, donc « puce ».
//
// La couleur retenue est celle du type dominant du groupe ; la taille du disque
// croît avec l'effectif, ce qui donne la densité au premier coup d'œil sans
// réutiliser la couleur pour deux significations.
function construireIconeCluster(cluster, typeCfg) {
  const enfants = cluster.getAllChildMarkers();

  const parType = {};
  for (const m of enfants) {
    const ty = m.options.typeDominant;
    if (ty) parType[ty] = (parType[ty] || 0) + 1;
  }
  const dominant = Object.keys(parType).sort((a, b) => parType[b] - parType[a])[0];
  const couleur  = typeCfg[dominant]?.color ?? '#6b7280';

  const n       = enfants.length;
  const taille  = n < 10 ? 34 : n < 50 ? 40 : 46;
  const melange = Object.keys(parType).length > 1;

  return L.divIcon({
    className: 'specimen-cluster',
    html: `
      <div style="
        width:${taille}px;height:${taille}px;border-radius:9999px;
        background:${couleur};color:#fff;
        display:flex;align-items:center;justify-content:center;
        font-family:Inter,system-ui,sans-serif;font-weight:700;
        font-size:${n < 100 ? 13 : 11}px;
        box-shadow:0 2px 8px rgb(0 0 0 / .35);
        border:2px solid rgb(255 255 255 / ${melange ? '.95' : '.75'});
      ">${n}</div>`,
    iconSize:   [taille, taille],
    iconAnchor: [taille / 2, taille / 2],
  });
}

// ── Construction HTML du marqueur (pin style, sans PNG) ───────
// Les PNG Leaflet ignorent width/height HTML → on utilise des pastilles CSS.
function buildMarkerHtml(point, visibleTypes, typeCfg) {
  const types = Object.keys(point.specimens).filter(ty => visibleTypes.has(ty));
  if (types.length === 0) return '';

  const total = types.reduce((s, ty) => s + (point.specimens[ty]?.total || 0), 0);

  const dominant = types.reduce((best, ty) =>
    (point.specimens[ty]?.total || 0) > (point.specimens[best]?.total || 0) ? ty : best,
    types[0]
  );
  const color = typeCfg[dominant]?.color || '#6b7280';

  // Pastilles colorées — une par type présent (pas d'image PNG dans le marqueur)
  const dots = types.map(ty =>
    `<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:${typeCfg[ty].color};flex-shrink:0;"></span>`
  ).join('');

  return `
    <div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;font-family:system-ui,sans-serif;">
      <div style="
        background:white;
        border:2px solid ${color};
        border-radius:6px;
        padding:2px 6px;
        display:flex;
        align-items:center;
        gap:3px;
        box-shadow:0 2px 8px rgba(0,0,0,0.25);
        white-space:nowrap;
        min-height:20px;
        min-width:20px;
        justify-content:center;
      ">
        ${dots}
        <span style="font-size:10px;font-weight:800;color:${color};margin-left:${types.length > 0 ? '2px' : '0'};">${total}</span>
      </div>
      <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${color};margin-top:-1px;"></div>
    </div>
  `;
}

// Échappe les caractères HTML pour éviter le XSS dans les popups Leaflet (innerHTML)
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ── Construction HTML du popup ────────────────────────────────
function buildPopupHtml(point, visibleTypes, typeCfg, t, lienExploration) {
  const { localite, typeMethode, dateCollecte, methodeId, specimens } = point;
  const mission = localite?.mission;

  const specimenRows = Object.entries(specimens)
    .filter(([ty]) => visibleTypes.has(ty))
    .map(([ty, data]) => {
      if (!data) return '';
      const cfg = typeCfg[ty];
      const exemples = data.items.slice(0, 2).map(x =>
        `<span style="display:inline-block;background:#f3f4f6;border-radius:4px;padding:1px 5px;font-size:10px;color:#4b5563;font-style:italic;">${esc(x.taxonomie || x.idTerrain || `#${x.id}`)}</span>`
      ).join(' ');
      return `
        <div style="display:flex;align-items:flex-start;gap:6px;padding:5px 0;border-bottom:1px solid #f3f4f6;">
          <img src="${esc(cfg.icon)}" style="width:16px;height:16px;max-width:16px;max-height:16px;display:block;object-fit:contain;flex-shrink:0;margin-top:1px;" />
          <div>
            <span style="font-size:11px;font-weight:700;color:${esc(cfg.color)};">${data.total} ${esc(cfg.label)}${data.total > 1 ? 's' : ''}</span>
            <div style="margin-top:2px;">${exemples}</div>
          </div>
        </div>
      `;
    }).join('');

  const dateStr = dateCollecte
    ? new Date(dateCollecte).toLocaleDateString(t('common.locale'), { day:'numeric', month:'long', year:'numeric' })
    : null;

  const region   = [localite?.region, localite?.district].filter(Boolean).map(esc).join(' · ');
  const projetBit = mission?.projet?.code
    ? `<span style="color:#9ca3af;margin-left:6px;">${esc(t('cartePage.popupProjet'))}</span> ${esc(mission.projet.code)}`
    : '';

  return `
    <div style="font-family:system-ui,sans-serif;min-width:230px;max-width:280px;padding:2px;">
      <div style="font-weight:700;font-size:13px;color:#111827;">${esc(localite?.nom) || '—'}</div>
      <div style="font-size:11px;color:#6b7280;margin-top:1px;">${region}</div>
      <div style="margin:8px 0;border-top:1px solid #e5e7eb;"></div>
      <div style="font-size:11px;color:#374151;margin-bottom:3px;">
        <span style="color:#9ca3af;">${esc(t('cartePage.popupMission'))}</span> ${esc(mission?.ordreMission) || '—'}
        ${projetBit}
      </div>
      <div style="font-size:11px;color:#374151;margin-bottom:${dateStr ? '3px' : '8px'};">
        <span style="color:#9ca3af;">${esc(t('cartePage.popupMethode'))}</span> ${esc(typeMethode?.nom) || '—'}
      </div>
      ${dateStr ? `<div style="font-size:11px;color:#374151;margin-bottom:8px;"><span style="color:#9ca3af;">${esc(t('cartePage.popupDate'))}</span> ${esc(dateStr)}</div>` : ''}
      ${specimenRows}
      ${lienExploration ? `<a
        href="/recherche?methodeId=${encodeURIComponent(methodeId)}"
        style="
          display:block;margin-top:10px;
          background:#1D9E75;color:white;
          text-align:center;padding:7px 0;
          border-radius:8px;font-size:11px;font-weight:600;
          text-decoration:none;cursor:pointer;
        "
      >${esc(t('cartePage.popupSeeInSearch'))}</a>` : ''}
    </div>
  `;
}

// ── Page ──────────────────────────────────────────────────────
export default function CartePage() {
  const t = useT();
  const typeCfg = getTypeCfg(t);
  const { user } = useAuthStore();

  // Types autorisés pour cet utilisateur
  const autorises = canBypass(user?.role)
    ? ['moustique', 'tique', 'puce', 'phlebotome', 'culicoide']
    : (user?.specimensAutorises || []);

  const [points,       setPoints]       = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [visibleTypes, setVisibleTypes] = useState(new Set(autorises));

  const mapRef      = useRef(null);  // div conteneur
  const instanceRef = useRef(null);  // instance L.Map
  const clusterRef  = useRef(null);  // L.MarkerClusterGroup — tous types confondus

  // La carte n'est construite qu'une fois, mais `iconCreateFunction` est
  // rappelée à chaque regroupement : elle doit lire les libellés et couleurs
  // COURANTS, pas ceux figés au montage (la langue peut changer entre-temps).
  const typeCfgRef = useRef(typeCfg);
  useEffect(() => { typeCfgRef.current = typeCfg; });

  // ── Chargement données ─────────────────────────────────────
  useEffect(() => {
    api.get('/carte/specimens')
      .then(r => setPoints(r.data.points || []))
      .catch(() => setPoints([]))
      .finally(() => setLoading(false));
  }, []);

  // ── Init carte Leaflet ─────────────────────────────────────
  useEffect(() => {
    if (instanceRef.current || !mapRef.current) return;

    const map = L.map(mapRef.current, { zoomControl: false })
      .setView([-19.5, 46.5], 6);
    instanceRef.current = map;

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    createBaseLayer(L, 'satellite').addTo(map);

    // UN seul groupe pour les trois types, et non un par type : deux pièges
    // voisins de types dominants différents produiraient sinon deux pastilles
    // superposées au même endroit. Les groupes par type ne servaient d'ailleurs
    // plus à l'affichage/masquage — celui-ci passe par la reconstruction des
    // marqueurs à chaque changement de `visibleTypes`.
    clusterRef.current = L.markerClusterGroup({
      // L'enveloppe au survol ajoute un polygone qui brouille la lecture du
      // terrain sur fond satellite.
      showCoverageOnHover: false,
      maxClusterRadius:    50,
      // Le regroupement reste actif à TOUS les niveaux de zoom, et c'est
      // délibéré. Depuis le modèle nuit-piège, un même piège relevé plusieurs
      // matins donne plusieurs méthodes aux coordonnées IDENTIQUES : 47
      // méthodes pour 20 positions sur la base de dev, jusqu'à 5 au même point.
      // Le désactiver au zoom maximal remettrait ces marqueurs exactement l'un
      // sur l'autre — le défaut que ce changement corrige. L'éclatement en
      // corolle au clic est le seul moyen de les atteindre.
      spiderfyOnMaxZoom:   true,
      chunkedLoading:      true,
      iconCreateFunction:  (cluster) => construireIconeCluster(cluster, typeCfgRef.current),
    }).addTo(map);

    setTimeout(() => map.invalidateSize(), 80);
    return () => { map.remove(); instanceRef.current = null; };
  }, []);

  // ── Mise à jour des marqueurs quand données ou filtres changent ──
  useEffect(() => {
    const map = instanceRef.current;
    if (!map || loading) return;

    const cluster = clusterRef.current;
    if (!cluster) return;
    cluster.clearLayers();

    if (points.length === 0) return;

    const bounds    = [];
    const marqueurs = [];

    points.forEach(point => {
      // Déterminer quels types sont visibles pour ce point
      const typesIci = Object.keys(point.specimens).filter(t => visibleTypes.has(t));
      if (typesIci.length === 0) return;

      const latlng = [point.latitude, point.longitude];
      bounds.push(latlng);

      // Icône HTML
      const html  = buildMarkerHtml(point, visibleTypes, typeCfg);
      const icon  = L.divIcon({
        className: 'specimen-pin',
        html,
        iconSize:   [48, 28],  // badge + flèche
        iconAnchor: [24, 28],  // pointe de la flèche = coordonnée GPS exacte
        popupAnchor:[0, -30],
      });

      // Type dominant du point : il donne sa couleur au marqueur ET pèse dans
      // celle de la pastille de regroupement qui l'absorbe.
      const dominant = typesIci.reduce((best, ty) =>
        (point.specimens[ty]?.total || 0) > (point.specimens[best]?.total || 0) ? ty : best,
        typesIci[0]
      );

      marqueurs.push(
        L.marker(latlng, { icon, typeDominant: dominant })
          .bindPopup(buildPopupHtml(point, visibleTypes, typeCfg, t, peut(user?.role, 'donnees.explorer')), {
            maxWidth: 300,
            className: 'specimen-popup',
          })
      );
    });

    // Ajout en une fois : `addLayers` ne recalcule le regroupement qu'une seule
    // fois, là où un `addLayer` par marqueur le referait à chaque insertion.
    cluster.addLayers(marqueurs);

    // Ajuster la vue sur les données visibles
    if (bounds.length > 0) {
      try { map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 }); } catch { /* fitBounds can throw on empty/invalid bounds */ }
    }
  }, [points, visibleTypes, loading, typeCfg, t, user?.role]);

  const toggleType = (type) => {
    setVisibleTypes(prev => {
      const next = new Set(prev);
      next.has(type) ? next.delete(type) : next.add(type);
      return next;
    });
  };

  // ── Stats ─────────────────────────────────────────────────
  const visiblePoints = points.filter(p =>
    Object.keys(p.specimens).some(t => visibleTypes.has(t))
  );
  // Compte en lecture seule (visiteur) : un type sans aucune fiche dans ses
  // projets n'apparaît ni dans les filtres ni dans les totaux (2026-12-17) —
  // « 0 Puce · 0 Phlébotome · 0 Culicoides » n'apprend rien à qui ne saisit
  // pas. Un compte qui saisit garde tous ses types.
  const totalType = (ty) => points.reduce((s, p) => s + (p.specimens[ty]?.total || 0), 0);
  const typesAffiches = loading || peut(user?.role, 'specimens.saisir')
    ? autorises
    : autorises.filter((ty) => totalType(ty) > 0);

  const statsParType = typesAffiches.reduce((acc, ty) => {
    if (visibleTypes.has(ty)) {
      acc[ty] = points.reduce((s, p) => s + (p.specimens[ty]?.total || 0), 0);
    }
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-fg flex items-center gap-2">
            <Map size={20} className="text-primary" /> {t('cartePage.title')}
          </h1>
          <p className="text-xs text-fg-subtle mt-0.5">
            {loading ? t('cartePage.loading') : interpolate(t('cartePage.sitesGeolocated'), { n: visiblePoints.length })}
          </p>
        </div>

        {/* Stats rapides */}
        {!loading && (
          <div className="hidden sm:flex items-center gap-3">
            {typesAffiches.filter(ty => visibleTypes.has(ty)).map(ty => (
              <div key={ty} className="flex items-center gap-1.5 text-xs font-medium" style={{ color: typeCfg[ty].color }}>
                <img src={typeCfg[ty].icon} width={14} height={14} alt={ty} className="object-contain" />
                {statsParType[ty] ?? 0} {typeCfg[ty].label}{statsParType[ty] > 1 ? 's' : ''}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Conteneur carte */}
      <div className="relative rounded-2xl overflow-hidden border border-border shadow-card"
           style={{ height: 'calc(100vh - 180px)', minHeight: 480 }}>

        {/* Spinner chargement */}
        {loading && (
          <div className="absolute inset-0 z-[900] flex items-center justify-center bg-surface/80 backdrop-blur-sm">
            <Spinner.Block label={t('cartePage.loadingData')} height="h-full" />
          </div>
        )}

        {/* Message aucune donnée */}
        {!loading && points.length === 0 && (
          <div className="absolute inset-0 z-[900] flex flex-col items-center justify-center bg-surface/80 backdrop-blur-sm gap-3">
            <Info size={32} className="text-fg-subtle" />
            <p className="text-sm font-medium text-fg">{t('cartePage.noSiteTitle')}</p>
            <p className="text-xs text-fg-subtle text-center max-w-xs">
              {t('cartePage.noSiteHint')}
            </p>
          </div>
        )}

        {/* ── Filtre types (flottant haut-gauche) ── */}
        <div style={{ position: 'absolute', top: 12, left: 12, zIndex: 800 }}>
          <div style={{
            background: 'rgba(255,255,255,0.95)',
            backdropFilter: 'blur(6px)',
            borderRadius: 12,
            border: '1.5px solid rgba(229,231,235,0.8)',
            boxShadow: '0 3px 12px rgba(0,0,0,0.12)',
            padding: '8px 10px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}>
            <p style={{ fontSize: 10, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
              {t('cartePage.filtersLabel')}
            </p>
            {typesAffiches.map(type => {
              const active = visibleTypes.has(type);
              const cfg    = typeCfg[type];
              const count  = points.reduce((s, p) => s + (p.specimens[type]?.total || 0), 0);
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => toggleType(type)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 7,
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: `1.5px solid ${active ? cfg.color : '#e5e7eb'}`,
                    background: active ? `${cfg.color}18` : 'transparent',
                    cursor: 'pointer',
                    transition: 'all 0.15s',
                    opacity: count === 0 ? 0.4 : 1,
                  }}
                >
                  <img src={cfg.icon} width={16} height={16} style={{ objectFit: 'contain' }} alt={type} />
                  <span style={{ fontSize: 12, fontWeight: 600, color: active ? cfg.color : '#9ca3af' }}>
                    {cfg.label}
                  </span>
                  <span style={{
                    fontSize: 10, fontWeight: 700,
                    color: active ? cfg.color : '#9ca3af',
                    background: active ? `${cfg.color}20` : '#f3f4f6',
                    borderRadius: 10, padding: '1px 6px',
                  }}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ── Recherche (flottante haut-droite) ── */}
        <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 800, width: 280, maxWidth: 'calc(100% - 24px)' }}>
          <MapSearchBar
            placeholder={t('cartePage.searchPlaceholder')}
            onSelect={(lat, lng) => instanceRef.current?.setView([lat, lng], 13, { animate: true })}
          />
        </div>

        {/* ── Légende (flottant bas-gauche) ── */}
        {!loading && visiblePoints.length > 0 && (
          <div style={{
            position: 'absolute', bottom: 30, left: 12, zIndex: 800,
            background: 'rgba(255,255,255,0.92)',
            backdropFilter: 'blur(6px)',
            borderRadius: 10,
            border: '1.5px solid rgba(229,231,235,0.8)',
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
            padding: '6px 10px',
            fontSize: 10,
            fontFamily: 'system-ui',
            color: '#6b7280',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span style={{ display: 'inline-block', width: 22, height: 12, background: 'white', border: '2px solid #1D9E75', borderRadius: 6 }} />
                {t('cartePage.legendSite')}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <Layers size={10} /> {t('cartePage.legendClickDetail')}
              </span>
            </div>
          </div>
        )}

        {/* ── Conteneur Leaflet ── */}
        <div ref={mapRef} style={{ width: '100%', height: '100%' }} />
      </div>
    </div>
  );
}
