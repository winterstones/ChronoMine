# GeoJSON — Spécification Complète

## Définition

**GeoJSON** (RFC 7946) est un format d'échange de données géospatiales basé sur JSON. Il représente des géométries (points, lignes, polygones) et leurs attributs dans un format lisible par les humains et les machines. Toutes les coordonnées sont exprimées en **WGS84 (EPSG:4326)** dans l'ordre `[longitude, latitude, altitude?]` — c'est une exigence de la spec RFC 7946.

---

## Les 9 types GeoJSON

```
GeoJSON Object
├── Geometry
│   ├── Point
│   ├── MultiPoint
│   ├── LineString
│   ├── MultiLineString
│   ├── Polygon
│   ├── MultiPolygon
│   └── GeometryCollection
├── Feature
└── FeatureCollection
```

---

## Exemples complets

### Point
```json
{
  "type": "Point",
  "coordinates": [7.4474, 46.9481]
}
```
> Coordonnées : `[longitude, latitude]` ou `[longitude, latitude, altitude]`.

---

### MultiPoint
```json
{
  "type": "MultiPoint",
  "coordinates": [
    [7.4474, 46.9481],
    [8.5417, 47.3769]
  ]
}
```

---

### LineString
```json
{
  "type": "LineString",
  "coordinates": [
    [7.4474, 46.9481],
    [7.5500, 47.0000],
    [8.5417, 47.3769]
  ]
}
```
> Minimum 2 points. Représente un trajet, une route, une frontière linéaire.

---

### MultiLineString
```json
{
  "type": "MultiLineString",
  "coordinates": [
    [[7.4, 46.9], [7.5, 47.0]],
    [[8.5, 47.3], [8.6, 47.4]]
  ]
}
```

---

### Polygon
```json
{
  "type": "Polygon",
  "coordinates": [
    [
      [7.42, 46.93],
      [7.47, 46.93],
      [7.47, 46.97],
      [7.42, 46.97],
      [7.42, 46.93]
    ]
  ]
}
```
> ⚠️ Le premier et le dernier point **doivent être identiques** (anneau fermé).  
> Le premier tableau = **anneau extérieur** (sens antihoraire).  
> Les tableaux suivants = **trous** (sens horaire).

Polygone avec trou :
```json
{
  "type": "Polygon",
  "coordinates": [
    [[7.42, 46.93], [7.47, 46.93], [7.47, 46.97], [7.42, 46.97], [7.42, 46.93]],
    [[7.43, 46.94], [7.44, 46.94], [7.44, 46.95], [7.43, 46.95], [7.43, 46.94]]
  ]
}
```

---

### MultiPolygon
```json
{
  "type": "MultiPolygon",
  "coordinates": [
    [[[7.42, 46.93], [7.47, 46.93], [7.47, 46.97], [7.42, 46.97], [7.42, 46.93]]],
    [[[8.50, 47.35], [8.55, 47.35], [8.55, 47.40], [8.50, 47.40], [8.50, 47.35]]]
  ]
}
```

---

### GeometryCollection
```json
{
  "type": "GeometryCollection",
  "geometries": [
    { "type": "Point", "coordinates": [7.4474, 46.9481] },
    { "type": "LineString", "coordinates": [[7.4, 46.9], [7.5, 47.0]] }
  ]
}
```

---

### Feature
```json
{
  "type": "Feature",
  "id": "incident-001",
  "geometry": {
    "type": "Point",
    "coordinates": [7.4474, 46.9481]
  },
  "properties": {
    "nom": "Incident Alpha",
    "severite": 3,
    "actif": true,
    "timestamp": "2024-08-24T10:30:00Z",
    "tags": ["militaire", "zone-rouge"]
  }
}
```
> `id` est optionnel mais recommandé pour les mises à jour.  
> `properties` peut être `null` ou contenir n'importe quel objet JSON.  
> `geometry` peut être `null` (Feature sans localisation connue).

---

### FeatureCollection
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": "sector-001",
      "geometry": {
        "type": "Polygon",
        "coordinates": [
          [[7.42, 46.93], [7.47, 46.93], [7.47, 46.97], [7.42, 46.97], [7.42, 46.93]]
        ]
      },
      "properties": {
        "nom": "Secteur Nord",
        "statut": "contrôlé",
        "force": 450
      }
    },
    {
      "type": "Feature",
      "id": "unit-002",
      "geometry": {
        "type": "Point",
        "coordinates": [7.4500, 46.9500]
      },
      "properties": {
        "nom": "Unité Bravo",
        "type": "infanterie",
        "vitesse_kmh": 12
      }
    }
  ]
}
```

---

## Manipulation en Python (avec geojson / shapely)

```python
import json
from shapely.geometry import shape, mapping, Point as ShapelyPoint

# Parser du GeoJSON
raw = '{"type":"Point","coordinates":[7.4474,46.9481]}'
geom = shape(json.loads(raw))
print(geom.wkt)  # POINT (7.4474 46.9481)

# Créer une FeatureCollection
from geojson import Feature, FeatureCollection, Point

fc = FeatureCollection([
    Feature(
        id="u1",
        geometry=Point([7.4474, 46.9481]),
        properties={"nom": "Alpha", "actif": True}
    )
])
print(json.dumps(fc, indent=2))

# Vérifier la validité
from geojson import loads
obj = loads(raw)
print(obj.is_valid)   # True
print(obj.errors())   # ''
```

---

## Manipulation en JavaScript (MapLibre / browser)

```javascript
// Charger et filtrer une FeatureCollection
const data = {
  type: "FeatureCollection",
  features: incidents.map(inc => ({
    type: "Feature",
    id: inc.uuid,
    geometry: { type: "Point", coordinates: [inc.lon, inc.lat] },
    properties: { severite: inc.severite, actif: inc.actif }
  }))
};

map.addSource("incidents", { type: "geojson", data });

// Filtrer les incidents actifs sévérité >= 3
map.setFilter("incidents-layer", [
  "all",
  ["==", ["get", "actif"], true],
  [">=", ["get", "severite"], 3]
]);
```

---

## À retenir pour l'entretien

1. **RFC 7946 impose WGS84 et l'ordre `[lon, lat]`** : c'est une erreur très commune d'inverser. PostGIS, Leaflet et d'autres ont leurs propres conventions — toujours vérifier.
2. **FeatureCollection + properties** est le pattern de base pour transmettre des données entre le backend et la carte : la géométrie porte la localisation, les `properties` portent les métadonnées métier (statut, sévérité, timestamp).
3. **Le Polygon doit être un anneau fermé** (premier == dernier point) et les trous sont des tableaux supplémentaires dans le tableau de coordonnées — oublier de fermer l'anneau est une erreur silencieuse fréquente.

---

## Question type

**Q : Comment structures-tu le flux de données temps réel entre ton backend et MapLibre pour afficher des unités qui se déplacent ?**

> **R :** J'utilise une `FeatureCollection` GeoJSON comme source MapLibre (`type: "geojson"`). À chaque mise à jour (SSE ou WebSocket), je reçois un delta d'événements. Côté client, je maintiens un `Map<uuid, Feature>` en mémoire. À la réception d'un événement, je mets à jour ou supprime le Feature correspondant, reconstruit la FeatureCollection et appelle `map.getSource('units').setData(featureCollection)`. MapLibre effectue un diff interne et ne re-rend que les features modifiées. Je batch les mises à jour avec `requestAnimationFrame` pour ne pas déclencher plusieurs re-renders par frame.
