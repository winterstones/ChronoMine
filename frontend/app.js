/**
 * MineTrack — app.js
 * Phase 1 : Carte statique MapLibre GL JS
 * -------------------------------------------------------
 * Architecture :
 *   - MapLibreController : gestion de la carte et des layers
 *   - UIController       : sidebar, stats, horloge
 *   - PopupManager       : popups mineurs & tunnels
 *   - LayerToggle        : boutons de contrôle
 */

'use strict';

/* ═══════════════════════════════════════════════════════════
   CONSTANTES
═══════════════════════════════════════════════════════════ */

const CONFIG = {
  center: [7.4550, 46.9480],
  zoom: 16,
  minZoom: 14,
  maxZoom: 20,
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  geojsonTunnels: 'tunnels.geojson',
  geojsonMiners:  'miners.geojson',
};

const STATUS_COLORS = {
  active:  '#3fb950',
  alert:   '#f0883e',
  offline: '#6e7681',
};

const TUNNEL_TYPE_COLORS = {
  tunnel:             '#4d9fe0',
  tunnel_evacuation:  '#f0c040',
};

const CHAMBER_STYLES = {
  chamber_control: { fill: 'rgba(100,170,255,0.2)', stroke: 'rgba(100,170,255,0.85)' },
  chamber_depot:   { fill: 'rgba(255,160,60,0.2)',  stroke: 'rgba(255,160,60,0.85)'  },
  chamber_refuge:  { fill: 'rgba(63,185,80,0.18)',  stroke: 'rgba(63,185,80,0.85)'   },
};

/* ═══════════════════════════════════════════════════════════
   UTILITAIRES
═══════════════════════════════════════════════════════════ */

function fmt(value, fallback = '—') {
  return (value !== null && value !== undefined) ? value : fallback;
}

function fmtTs(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('fr-CH', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch { return iso; }
}

function batteryColor(pct) {
  if (pct === 0 || pct === null || pct === undefined) return '#6e7681';
  if (pct <= 20) return '#f85149';
  if (pct <= 50) return '#f0883e';
  return '#3fb950';
}

function tunnelColor(type) {
  return TUNNEL_TYPE_COLORS[type] || '#4d9fe0';
}

/* ═══════════════════════════════════════════════════════════
   POPUP MANAGER
═══════════════════════════════════════════════════════════ */

class PopupManager {
  constructor(map) {
    this._map = map;
    this._popup = new maplibregl.Popup({
      closeButton: true,
      closeOnClick: false,
      maxWidth: '280px',
      offset: 15,
    });
  }

  /** Popup d'un mineur */
  showMiner(feature, lngLat) {
    const p = feature.properties;
    const statusColor = STATUS_COLORS[p.status] || '#6e7681';

    const alertBanner = p.alert_reason
      ? `<div class="popup-alert-banner">⚠ ${p.alert_reason}</div>`
      : '';

    const heartRate = (p.status === 'offline' || p.heart_rate === null)
      ? '<span class="no-signal">NO SIGNAL</span>'
      : `${p.heart_rate} bpm`;

    const o2 = (p.status === 'offline' || p.o2_pct === null)
      ? '<span class="no-signal">NO SIGNAL</span>'
      : `${p.o2_pct}%`;

    const battery = (p.status === 'offline')
      ? '<span class="no-signal">ÉTEINT</span>'
      : `${p.battery_pct}%`;

    const html = `
      <div class="popup-header">
        <div class="popup-status-indicator" style="background:${statusColor}"></div>
        <div>
          <div class="popup-name">${p.name}</div>
          <div class="popup-role">${p.role}</div>
        </div>
      </div>
      <div class="popup-body">
        <div class="popup-row">
          <span class="label">Galerie</span>
          <span class="value">${fmt(p.tunnel)}</span>
        </div>
        <div class="popup-row">
          <span class="label">Profondeur</span>
          <span class="value">${fmt(p.depth_m)} m</span>
        </div>
        <div class="popup-row">
          <span class="label">Batterie</span>
          <span class="value">${battery}</span>
        </div>
        <div class="popup-row">
          <span class="label">Fréq. cardiaque</span>
          <span class="value">${heartRate}</span>
        </div>
        <div class="popup-row">
          <span class="label">O₂ ambiant</span>
          <span class="value">${o2}</span>
        </div>
        <div class="popup-row">
          <span class="label">Dernier signal</span>
          <span class="value">${fmtTs(p.last_update)}</span>
        </div>
        <div class="popup-row">
          <span class="label">Statut</span>
          <span class="value" style="color:${statusColor};text-transform:uppercase;font-weight:700">${p.status}</span>
        </div>
      </div>
      ${alertBanner}
    `;

    this._popup.setLngLat(lngLat).setHTML(html).addTo(this._map);
  }

  /** Popup d'un tunnel / galerie */
  showTunnel(feature, lngLat) {
    const p = feature.properties;
    const typeLabel = {
      tunnel:             'Galerie',
      tunnel_evacuation:  'Galerie d\'évacuation',
      chamber_control:    'Salle de contrôle',
      chamber_depot:      'Dépôt',
      chamber_refuge:     'Zone de refuge',
      shaft_main:         'Puits principal',
      shaft_emergency:    'Puits de secours',
    }[p.type] || p.type;

    const extra = p.length_m
      ? `<div class="popup-row"><span class="label">Longueur</span><span class="value">${p.length_m} m</span></div>`
      : '';

    const widthOrArea = p.width_m
      ? `<div class="popup-row"><span class="label">Largeur</span><span class="value">${p.width_m} m</span></div>`
      : p.area_m2
        ? `<div class="popup-row"><span class="label">Surface</span><span class="value">${p.area_m2} m²</span></div>`
        : '';

    const capacity = p.capacity !== undefined
      ? `<div class="popup-row"><span class="label">Capacité</span><span class="value">${p.capacity === 0 ? 'N/A' : p.capacity + ' pers.'}</span></div>`
      : '';

    const statusColor = {
      operational: '#3fb950',
      maintenance:  '#f0883e',
      restricted:   '#f85149',
      standby:      '#4d9fe0',
    }[p.status] || '#6e7681';

    const html = `
      <div class="popup-tunnel-header">${p.name}</div>
      <div class="popup-tunnel-body">
        <div class="popup-row"><span class="label">Type</span><span class="value">${typeLabel}</span></div>
        <div class="popup-row"><span class="label">Profondeur</span><span class="value">${fmt(p.depth_m)} m</span></div>
        ${extra}${widthOrArea}${capacity}
        <div class="popup-row">
          <span class="label">Statut</span>
          <span class="value" style="color:${statusColor};text-transform:uppercase">${p.status}</span>
        </div>
      </div>
    `;

    this._popup.setLngLat(lngLat).setHTML(html).addTo(this._map);
  }

  close() { this._popup.remove(); }
}

/* ═══════════════════════════════════════════════════════════
   MAP CONTROLLER
═══════════════════════════════════════════════════════════ */

class MapLibreController {
  constructor(containerId, popupManager) {
    this._popupMgr = popupManager;
    this._map = null;
    this._minersData = null;
    this._tunnelsData = null;
    this._minerMarkers = [];
    this._shaftMarkers = [];
    this._layerVisibility = {
      tunnels:  true,
      chambers: true,
      miners:   true,
      shafts:   true,
    };
    this._containerId = containerId;
  }

  async init() {
    this._map = new maplibregl.Map({
      container: this._containerId,
      style: {
        version: 8,
        sources: {
          'osm-tiles': {
            type: 'raster',
            tiles: [CONFIG.tileUrl],
            tileSize: 256,
            attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
          },
        },
        layers: [{
          id: 'osm-layer',
          type: 'raster',
          source: 'osm-tiles',
          paint: {
            'raster-opacity': 0.55,
            'raster-brightness-min': 0,
            'raster-brightness-max': 0.15,
            'raster-saturation': -0.8,
            'raster-contrast': 0.1,
          },
        }],
      },
      center: CONFIG.center,
      zoom: CONFIG.zoom,
      minZoom: CONFIG.minZoom,
      maxZoom: CONFIG.maxZoom,
    });

    this._map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
    this._map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    await this._map.once('load');
    await this._loadData();
    this._addTunnelLayers();
    this._addChamberLayers();
    this._addShaftMarkers();
    this._addMinerMarkers();
    this._bindMapEvents();
  }

  async _loadData() {
    const [tunnelsResp, minersResp] = await Promise.all([
      fetch(CONFIG.geojsonTunnels),
      fetch(CONFIG.geojsonMiners),
    ]);

    if (!tunnelsResp.ok) throw new Error(`Impossible de charger ${CONFIG.geojsonTunnels}`);
    if (!minersResp.ok)  throw new Error(`Impossible de charger ${CONFIG.geojsonMiners}`);

    this._tunnelsData = await tunnelsResp.json();
    this._minersData  = await minersResp.json();
  }

  /* ── TUNNEL LAYERS ────────────────────────────────────── */
  _addTunnelLayers() {
    // Filtrer uniquement les LineStrings (tunnels)
    const tunnelFeatures = {
      type: 'FeatureCollection',
      features: this._tunnelsData.features.filter(f =>
        f.geometry.type === 'LineString'
      ),
    };

    this._map.addSource('tunnels', { type: 'geojson', data: tunnelFeatures });

    // Ombre / halo
    this._map.addLayer({
      id: 'tunnels-glow',
      type: 'line',
      source: 'tunnels',
      paint: {
        'line-color': [
          'match', ['get', 'type'],
          'tunnel_evacuation', '#f0c040',
          '#4d9fe0',
        ],
        'line-width': 14,
        'line-opacity': 0.12,
        'line-blur': 4,
      },
    });

    // Ligne principale
    this._map.addLayer({
      id: 'tunnels-line',
      type: 'line',
      source: 'tunnels',
      paint: {
        'line-color': [
          'match', ['get', 'type'],
          'tunnel_evacuation', '#f0c040',
          '#4d9fe0',
        ],
        'line-width': [
          'interpolate', ['linear'], ['zoom'],
          14, 2.5,
          16, 4,
          18, 6,
        ],
        'line-opacity': 0.9,
        'line-cap': 'round',
        'line-join': 'round',
      },
    });

    // Tirets pour galerie en maintenance
    this._map.addLayer({
      id: 'tunnels-dash',
      type: 'line',
      source: 'tunnels',
      filter: ['==', ['get', 'status'], 'maintenance'],
      paint: {
        'line-color': '#f0883e',
        'line-width': 2,
        'line-dasharray': [3, 4],
        'line-opacity': 0.8,
      },
    });
  }

  /* ── CHAMBER LAYERS ───────────────────────────────────── */
  _addChamberLayers() {
    const chamberFeatures = {
      type: 'FeatureCollection',
      features: this._tunnelsData.features.filter(f =>
        f.geometry.type === 'Polygon'
      ),
    };

    this._map.addSource('chambers', { type: 'geojson', data: chamberFeatures });

    // Remplissage
    this._map.addLayer({
      id: 'chambers-fill',
      type: 'fill',
      source: 'chambers',
      paint: {
        'fill-color': [
          'match', ['get', 'type'],
          'chamber_control', 'rgba(100,170,255,0.20)',
          'chamber_depot',   'rgba(255,160,60,0.20)',
          'chamber_refuge',  'rgba(63,185,80,0.18)',
          'rgba(200,200,255,0.15)',
        ],
        'fill-opacity': 1,
      },
    });

    // Contour
    this._map.addLayer({
      id: 'chambers-outline',
      type: 'line',
      source: 'chambers',
      paint: {
        'line-color': [
          'match', ['get', 'type'],
          'chamber_control', 'rgba(100,170,255,0.85)',
          'chamber_depot',   'rgba(255,160,60,0.85)',
          'chamber_refuge',  'rgba(63,185,80,0.85)',
          'rgba(200,200,255,0.5)',
        ],
        'line-width': 2,
        'line-opacity': 0.9,
      },
    });
  }

  /* ── SHAFT MARKERS ────────────────────────────────────── */
  _addShaftMarkers() {
    const shafts = this._tunnelsData.features.filter(f => f.geometry.type === 'Point');

    shafts.forEach(feature => {
      const p = feature.properties;
      const el = document.createElement('div');
      const isMain = p.type === 'shaft_main';
      el.className = `shaft-marker ${isMain ? 'shaft-main' : 'shaft-emergency'}`;
      el.textContent = isMain ? '⬇' : '🆘';
      el.title = p.name;
      el.setAttribute('aria-label', p.name);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this._popupMgr.showTunnel(feature, feature.geometry.coordinates);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat(feature.geometry.coordinates)
        .addTo(this._map);

      this._shaftMarkers.push({ marker, feature });
    });
  }

  /* ── MINER MARKERS ────────────────────────────────────── */
  _addMinerMarkers() {
    this._minersData.features.forEach(feature => {
      const p = feature.properties;
      const el = document.createElement('div');
      el.className = `miner-marker status-${p.status}`;
      el.setAttribute('data-miner-id', p.id);
      el.setAttribute('aria-label', `Mineur : ${p.name}`);
      el.title = `${p.name} — ${p.status}`;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this._popupMgr.showMiner(feature, feature.geometry.coordinates);
        UIController.highlightMinerCard(p.id);
      });

      const marker = new maplibregl.Marker({ element: el })
        .setLngLat(feature.geometry.coordinates)
        .addTo(this._map);

      this._minerMarkers.push({ marker, feature, element: el });
    });
  }

  /* ── MAP EVENTS ───────────────────────────────────────── */
  _bindMapEvents() {
    // Hover curseur sur tunnels
    this._map.on('mouseenter', 'tunnels-line', () => {
      this._map.getCanvas().style.cursor = 'pointer';
    });
    this._map.on('mouseleave', 'tunnels-line', () => {
      this._map.getCanvas().style.cursor = '';
    });

    // Clic sur tunnel
    this._map.on('click', 'tunnels-line', (e) => {
      if (e.features.length === 0) return;
      this._popupMgr.showTunnel(e.features[0], e.lngLat);
    });

    // Hover sur chambre
    this._map.on('mouseenter', 'chambers-fill', () => {
      this._map.getCanvas().style.cursor = 'pointer';
    });
    this._map.on('mouseleave', 'chambers-fill', () => {
      this._map.getCanvas().style.cursor = '';
    });

    // Clic sur chambre
    this._map.on('click', 'chambers-fill', (e) => {
      if (e.features.length === 0) return;
      this._popupMgr.showTunnel(e.features[0], e.lngLat);
    });
  }

  /* ── LAYER TOGGLES ────────────────────────────────────── */
  toggleLayer(layerName) {
    const visible = !this._layerVisibility[layerName];
    this._layerVisibility[layerName] = visible;
    const vis = visible ? 'visible' : 'none';

    const layerMap = {
      tunnels: ['tunnels-glow', 'tunnels-line', 'tunnels-dash'],
      chambers: ['chambers-fill', 'chambers-outline'],
    };

    if (layerMap[layerName]) {
      layerMap[layerName].forEach(id => {
        if (this._map.getLayer(id)) {
          this._map.setLayoutProperty(id, 'visibility', vis);
        }
      });
    }

    if (layerName === 'miners') {
      this._minerMarkers.forEach(({ element }) => {
        element.style.display = visible ? '' : 'none';
      });
    }

    if (layerName === 'shafts') {
      this._shaftMarkers.forEach(({ marker }) => {
        const el = marker.getElement();
        el.style.display = visible ? '' : 'none';
      });
    }

    return visible;
  }

  /** Re-centrer la carte sur la zone de la mine */
  centerMap() {
    this._map.flyTo({
      center: CONFIG.center,
      zoom: CONFIG.zoom,
      duration: 1200,
      easing: t => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t,
    });
  }

  /** Aller sur un mineur spécifique */
  flyToMiner(minerId) {
    const entry = this._minerMarkers.find(m => m.feature.properties.id === minerId);
    if (!entry) return;
    this._map.flyTo({
      center: entry.feature.geometry.coordinates,
      zoom: 18,
      duration: 900,
    });
    setTimeout(() => {
      this._popupMgr.showMiner(entry.feature, entry.feature.geometry.coordinates);
    }, 950);
  }

  getMinersData() { return this._minersData; }
}

/* ═══════════════════════════════════════════════════════════
   UI CONTROLLER (sidebar, stats, horloge)
═══════════════════════════════════════════════════════════ */

const UIController = {
  _mapCtrl: null,

  init(mapCtrl) {
    this._mapCtrl = mapCtrl;
    this._startClock();
  },

  /** Peuple la sidebar avec les cartes mineurs */
  populateMiners(geojson) {
    const container = document.getElementById('miners-list');
    if (!container) return;
    container.innerHTML = '';

    const counts = { active: 0, alert: 0, offline: 0 };

    geojson.features.forEach(feature => {
      const p = feature.properties;
      counts[p.status] = (counts[p.status] || 0) + 1;

      const card = document.createElement('div');
      card.className = `miner-card ${p.status}`;
      card.setAttribute('data-miner-id', p.id);
      card.setAttribute('id', `miner-card-${p.id}`);
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', `Voir ${p.name}`);

      const battColor = batteryColor(p.battery_pct);
      const battWidth = p.status === 'offline' ? 0 : (p.battery_pct || 0);

      const heartRateHtml = (p.heart_rate !== null && p.heart_rate !== undefined && p.status !== 'offline')
        ? `♥ <span class="val">${p.heart_rate}</span>`
        : '<span class="no-signal">NO SIG</span>';

      card.innerHTML = `
        <div class="miner-header">
          <div>
            <div class="miner-name">${p.name}</div>
            <div class="miner-role">${p.role}</div>
          </div>
          <span class="miner-status-badge badge-${p.status}">${p.status}</span>
        </div>
        <div class="miner-meta">
          <span>↓ <span class="val">${p.depth_m}m</span></span>
          <span>🔋 <span class="val" style="color:${battColor}">${p.status === 'offline' ? '—' : p.battery_pct + '%'}</span></span>
          <span>${heartRateHtml}</span>
          <span>🕐 <span class="val">${fmtTs(p.last_update)}</span></span>
        </div>
        <div class="battery-bar-wrap">
          <div class="battery-bar" style="width:${battWidth}%;background:${battColor}"></div>
        </div>
      `;

      card.addEventListener('click', () => {
        this._mapCtrl.flyToMiner(p.id);
        this.highlightMinerCard(p.id);
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          card.click();
        }
      });

      container.appendChild(card);
    });

    this._updateStats(counts);
  },

  /** Surlignes la carte mineur sélectionnée */
  highlightMinerCard(minerId) {
    document.querySelectorAll('.miner-card').forEach(c => c.classList.remove('selected'));
    const card = document.getElementById(`miner-card-${minerId}`);
    if (card) {
      card.classList.add('selected');
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  },

  _updateStats(counts) {
    const el = id => document.getElementById(id);
    if (el('stat-active'))  el('stat-active').textContent  = counts.active  || 0;
    if (el('stat-alert'))   el('stat-alert').textContent   = counts.alert   || 0;
    if (el('stat-offline')) el('stat-offline').textContent = counts.offline || 0;
  },

  _startClock() {
    const el = document.getElementById('live-clock');
    if (!el) return;
    const tick = () => {
      el.textContent = new Date().toLocaleTimeString('fr-CH', {
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    };
    tick();
    setInterval(tick, 1000);
  },
};

/* ═══════════════════════════════════════════════════════════
   LAYER TOGGLE CONTROLLER
═══════════════════════════════════════════════════════════ */

class LayerToggle {
  constructor(mapCtrl) {
    this._mapCtrl = mapCtrl;
  }

  init() {
    // Bouton : Centrer
    const btnCenter = document.getElementById('btn-center');
    if (btnCenter) {
      btnCenter.addEventListener('click', () => {
        this._mapCtrl.centerMap();
        this._flashButton(btnCenter);
      });
    }

    // Toggles de couches
    ['tunnels', 'chambers', 'miners', 'shafts'].forEach(layer => {
      const btn = document.getElementById(`btn-toggle-${layer}`);
      if (!btn) return;
      btn.addEventListener('click', () => {
        const visible = this._mapCtrl.toggleLayer(layer);
        btn.classList.toggle('active', !visible);
        const icon = btn.querySelector('.icon');
        if (icon) icon.textContent = visible ? '👁' : '🚫';
      });
    });
  }

  _flashButton(btn) {
    btn.style.opacity = '0.5';
    setTimeout(() => { btn.style.opacity = ''; }, 200);
  }
}

/* ═══════════════════════════════════════════════════════════
   BOOTSTRAP
═══════════════════════════════════════════════════════════ */

async function bootstrap() {
  try {
    const popupMgr = new PopupManager(null); // map injecté après

    const mapCtrl = new MapLibreController('map', popupMgr);

    // Injecter la vraie map dans le popupMgr
    await mapCtrl.init();
    popupMgr._map = mapCtrl._map;

    UIController.init(mapCtrl);
    UIController.populateMiners(mapCtrl.getMinersData());

    const layerToggle = new LayerToggle(mapCtrl);
    layerToggle.init();

    console.info('[MineTrack] Phase 1 initialisée avec succès.');
  } catch (err) {
    console.error('[MineTrack] Erreur au démarrage :', err);

    const mapEl = document.getElementById('map');
    if (mapEl) {
      mapEl.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:center;height:100%;flex-direction:column;gap:16px;color:#f0883e;font-family:monospace">
          <div style="font-size:24px">⚠</div>
          <div><strong>Erreur de chargement</strong></div>
          <div style="font-size:12px;color:#8b949e">Ouvrez la console (F12) pour les détails.</div>
          <div style="font-size:11px;color:#6e7681;max-width:400px;text-align:center">
            Assurez-vous d'ouvrir via un serveur local (ou activez CORS pour file://).
          </div>
        </div>`;
    }
  }
}

// Attendre que le DOM soit prêt
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
