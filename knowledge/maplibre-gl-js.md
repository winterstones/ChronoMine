# MapLibre GL JS — API Principale

## Définition

**MapLibre GL JS** est une bibliothèque JavaScript open-source (fork communautaire de Mapbox GL JS v1) pour le rendu de cartes vectorielles interactives via **WebGL**. Contrairement à Leaflet (rendu DOM/Canvas 2D), MapLibre exploite le GPU pour afficher des millions de points/lignes avec des performances constantes. Le style (couleurs, icônes, filtres) est déclaratif en JSON, permettant des modifications dynamiques sans re-render complet.

---

## Initialisation

```javascript
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

const map = new maplibregl.Map({
  container: 'map',           // id de la div cible
  style: 'https://demotiles.maplibre.org/style.json', // ou style perso
  center: [7.4474, 46.9481],  // [lon, lat] — Berne
  zoom: 12,
  bearing: 0,                 // rotation (degrés)
  pitch: 0,                   // inclinaison 3D (0-60°)
  antialias: true
});
```

---

## API Principale

### `addSource(id, sourceConfig)`
Enregistre une source de données. La source peut être GeoJSON, tuiles vectorielles, raster, image, vidéo.

```javascript
// Source GeoJSON statique
map.addSource('incidents', {
  type: 'geojson',
  data: featureCollection,       // objet JS ou URL
  cluster: true,                 // activer le clustering
  clusterMaxZoom: 14,
  clusterRadius: 50
});

// Source GeoJSON dynamique (mise à jour temps réel)
map.getSource('incidents').setData(newFeatureCollection);

// Source tuiles vectorielles
map.addSource('terrain', {
  type: 'vector',
  url: 'https://tiles.example.com/tiles.json'
});
```

---

### `addLayer(layerConfig, beforeId?)`
Ajoute un layer de rendu lié à une source. `beforeId` permet d'insérer le layer sous un autre (ex: sous les labels de rues).

```javascript
// Cercles pour des points
map.addLayer({
  id: 'incidents-circles',
  type: 'circle',
  source: 'incidents',
  filter: ['!', ['has', 'point_count']], // exclure clusters
  paint: {
    'circle-radius': [
      'interpolate', ['linear'], ['get', 'severite'],
      1, 6,
      5, 18
    ],
    'circle-color': [
      'match', ['get', 'statut'],
      'actif',    '#ef4444',
      'résolu',   '#22c55e',
      '#94a3b8'  // défaut
    ],
    'circle-stroke-width': 2,
    'circle-stroke-color': '#ffffff'
  }
});

// Ligne / trajet
map.addLayer({
  id: 'routes',
  type: 'line',
  source: 'routes-source',
  layout: {
    'line-join': 'round',
    'line-cap': 'round'
  },
  paint: {
    'line-color': '#3b82f6',
    'line-width': 3,
    'line-dasharray': [2, 4]  // tirets
  }
});

// Remplissage polygone
map.addLayer({
  id: 'zones-fill',
  type: 'fill',
  source: 'zones',
  paint: {
    'fill-color': '#ef4444',
    'fill-opacity': 0.25
  }
});

// Texte / symboles
map.addLayer({
  id: 'labels',
  type: 'symbol',
  source: 'incidents',
  layout: {
    'text-field': ['get', 'nom'],
    'text-size': 13,
    'text-offset': [0, 1.5],
    'icon-image': 'marker-icon',
    'icon-size': 1.2
  }
});
```

---

### `setFilter(layerId, filter)`
Filtre les features affichées dans un layer **sans modifier la source**. Très performant (côté GPU).

```javascript
// Afficher uniquement les incidents actifs de sévérité ≥ 3
map.setFilter('incidents-circles', [
  'all',
  ['==', ['get', 'actif'], true],
  ['>=', ['get', 'severite'], 3]
]);

// Réinitialiser (afficher tout)
map.setFilter('incidents-circles', null);

// Opérateurs disponibles : ==, !=, <, <=, >, >=, in, !in
// Combinateurs : all, any, none, !
// Fonctions : get, has, length, to-number, case, match, coalesce
```

---

### `flyTo(options)` / `easeTo(options)` / `jumpTo(options)`

```javascript
// Animation fluide vers une position
map.flyTo({
  center: [7.4474, 46.9481],
  zoom: 15,
  bearing: 30,
  pitch: 45,
  duration: 2000,        // ms
  easing: t => t         // fonction d'easing custom
});

// Transition sans animation (utile pour mises à jour fréquentes)
map.jumpTo({ center: [lon, lat], zoom: 14 });

// Cadrer sur une bounding box
map.fitBounds([[west, south], [east, north]], {
  padding: 40,
  maxZoom: 16
});
```

---

### Événements (`on`)

```javascript
// Chargement complet du style
map.on('load', () => {
  map.addSource(/* ... */);
  map.addLayer(/* ... */);
});

// Clic sur un feature
map.on('click', 'incidents-circles', (e) => {
  const feature = e.features[0];
  new maplibregl.Popup()
    .setLngLat(e.lngLat)
    .setHTML(`<h3>${feature.properties.nom}</h3>`)
    .addTo(map);
});

// Survol — changer le curseur
map.on('mouseenter', 'incidents-circles', () => {
  map.getCanvas().style.cursor = 'pointer';
});
map.on('mouseleave', 'incidents-circles', () => {
  map.getCanvas().style.cursor = '';
});

// Fin de mouvement (caméra)
map.on('moveend', () => {
  const bounds = map.getBounds();
  fetchIncidentsInBounds(bounds); // charger les données de la vue
});

// Rendu terminé (pour tests / screenshots)
map.on('idle', () => console.log('Map is idle'));
```

---

### Popup & Marker

```javascript
// Popup
const popup = new maplibregl.Popup({ closeOnClick: false })
  .setLngLat([7.4474, 46.9481])
  .setHTML('<div class="popup">Berne — QG</div>')
  .addTo(map);

// Marker HTML custom
const el = document.createElement('div');
el.className = 'custom-marker';
new maplibregl.Marker({ element: el, anchor: 'center' })
  .setLngLat([7.4474, 46.9481])
  .addTo(map);
```

---

### Mise à jour temps réel (pattern complet)

```javascript
class LiveMap {
  #features = new Map(); // uuid → Feature
  #pendingUpdate = false;

  updateUnit(unit) {
    this.#features.set(unit.uuid, {
      type: 'Feature',
      id: unit.uuid,
      geometry: { type: 'Point', coordinates: [unit.lon, unit.lat] },
      properties: { ...unit }
    });
    this.#scheduleRender();
  }

  #scheduleRender() {
    if (this.#pendingUpdate) return;
    this.#pendingUpdate = true;
    requestAnimationFrame(() => {
      map.getSource('units').setData({
        type: 'FeatureCollection',
        features: [...this.#features.values()]
      });
      this.#pendingUpdate = false;
    });
  }
}
```

---

## Comparaison avec Leaflet et OpenLayers

| Critère | **MapLibre GL JS** | **Leaflet** | **OpenLayers** |
|---|---|---|---|
| Rendu | WebGL (GPU) | DOM + Canvas 2D | Canvas 2D + WebGL partiel |
| Données vectorielles | Natif (MVT) | Plugin requis | Natif |
| Performances (>100k features) | ✅ Excellent | ❌ Limité | ✅ Bon |
| Carte 3D / inclinaison | ✅ Natif | ❌ Non | ❌ Limité |
| Style dynamique | ✅ Expressions GL | ❌ CSS/JS manuels | ✅ SLD/custom |
| Taille bundle | ~600 KB gz | ~40 KB gz | ~400 KB gz |
| Courbe d'apprentissage | Moyenne | Faible | Élevée |
| Open-source (licence) | BSD-3 | BSD-2 | BSD-2 |
| Cas d'usage idéal | Maps haute perf, temps réel | Prototypes, cartes simples | GIS entreprise, OGC |

**Quand choisir MapLibre** : projets nécessitant du rendu temps réel (Situation Awareness), des millions de features, du 3D, ou des tuiles vectorielles (MVT).

---

## À retenir pour l'entretien

1. **MapLibre utilise WebGL** : toutes les données passent par le GPU via des shaders, ce qui explique pourquoi `setFilter` et les expressions de style sont si performants — aucun re-render JavaScript, tout est calculé côté GPU.
2. **Le pattern source/layer** est fondamental : une source contient les données brutes, plusieurs layers peuvent la référencer avec des styles et des filtres différents (ex: cercles pour les actifs, icône différente pour les résolus).
3. **`requestAnimationFrame` + `setData`** est la bonne pratique pour les mises à jour temps réel : évite de déclencher plusieurs re-renders par frame lors de rafales d'événements WebSocket.

---

## Question type

**Q : Comment afficheriez-vous en temps réel 500 véhicules militaires se déplaçant sur une carte, avec des couleurs selon leur statut ?**

> **R :** Je crée une source GeoJSON `units` avec une `FeatureCollection`. Chaque véhicule est un Feature avec ses coordonnées et `properties.statut`. Le layer utilise une expression `match` sur `statut` pour les couleurs. Côté temps réel, je m'abonne à un canal WebSocket qui envoie des patches de position. Je maintiens un `Map<uuid, Feature>` côté client. À chaque message, je mets à jour le Feature correspondant et je programme un `requestAnimationFrame` pour appeler `source.setData()` — le flag `pendingUpdate` évite les appels multiples dans la même frame. Résultat : 60 fps même avec 500 véhicules, car MapLibre ne retransmet au GPU que ce qui a changé.
