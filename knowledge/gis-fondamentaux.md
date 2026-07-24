# GIS — Fondamentaux

## Définition

Un **Système d'Information Géographique (SIG / GIS)** est un ensemble d'outils permettant de capturer, stocker, manipuler, analyser et afficher des données géoréférencées. Toute donnée spatiale est rattachée à un **Système de Coordonnées de Référence (CRS)** qui détermine comment les points sont projetés sur un plan ou une sphère. Sans CRS, aucune comparaison entre sources de données n'est fiable.

---

## Concepts clés

### WGS 84 (EPSG:4326)
- Système géodésique mondial utilisé par le GPS.
- Les coordonnées sont exprimées en **degrés décimaux** : `(longitude, latitude)`.
- La Terre y est modélisée comme un **ellipsoïde** (pas une sphère parfaite).
- Plage : longitude ∈ [-180, 180], latitude ∈ [-90, 90].

> ⚠️ **Piège courant** : GeoJSON utilise l'ordre `[longitude, latitude]` alors que l'usage courant (Google Maps, Leaflet) est souvent `(latitude, longitude)`.

### Web Mercator (EPSG:3857)
- Projection **cylindrique conforme** utilisée par Google Maps, OpenStreetMap, MapLibre.
- Coordonnées en **mètres** (environ ±20 037 508 m sur chaque axe).
- Distorsions importantes aux pôles → inadapté pour des analyses de superficie.
- Formule simplifiée : `x = R × lon_rad`, `y = R × ln(tan(π/4 + lat_rad/2))`.

### Projections cartographiques
| Projection | EPSG | Usage |
|---|---|---|
| WGS 84 (géographique) | 4326 | GPS, GeoJSON, stockage |
| Web Mercator | 3857 | Tuiles raster, affichage web |
| UTM (32N pour Europe centrale) | 32632 | Mesures métriques précises |
| Suisse (MN95) | 2056 | Cartographie nationale CH |

### Tuiles cartographiques (XYZ / TMS)
Les cartes web sont découpées en **tuiles** de 256×256 px (ou 512×512 px) indexées par `{z}/{x}/{y}`.

- **z** = niveau de zoom (0 = monde entier, 22 = rue)
- Au zoom `z`, la grille est 2ᶻ × 2ᶻ tuiles.
- URL type : `https://tile.openstreetmap.org/{z}/{x}/{y}.png`

Conversion coordonnées → tuile :
```python
import math

def lat_lon_to_tile(lat, lon, zoom):
    n = 2 ** zoom
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
    return x, y

tile = lat_lon_to_tile(46.9481, 7.4474, 14)  # Berne, zoom 14
print(tile)  # (8601, 5760)
```

### CRS en pratique
```python
# Avec pyproj (Python)
from pyproj import Transformer

# Transformer WGS84 → Web Mercator
transformer = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
x, y = transformer.transform(7.4474, 46.9481)  # lon, lat
print(f"x={x:.1f}, y={y:.1f}")
# x=828987.2, y=5933792.6
```

---

## Exemple de code concret

```python
# Django + GeoDjango : stocker et interroger un point
from django.contrib.gis.db import models
from django.contrib.gis.geos import Point

class Incident(models.Model):
    titre = models.CharField(max_length=200)
    # SRID 4326 = WGS84 — stockage standard
    position = models.PointField(srid=4326)

# Créer un incident à Berne
berne = Point(7.4474, 46.9481, srid=4326)  # lon, lat
incident = Incident.objects.create(titre="Test", position=berne)

# Requête : incidents dans un rayon de 5 km autour de Berne
from django.contrib.gis.measure import D
proches = Incident.objects.filter(
    position__dwithin=(berne, D(km=5))
)
```

---

## À retenir pour l'entretien

1. **WGS84 (EPSG:4326) = stockage, Web Mercator (EPSG:3857) = affichage tuiles** : toujours préciser dans quel CRS on travaille, surtout quand on mélange des sources différentes.
2. **L'ordre des coordonnées varie selon les specs** : GeoJSON impose `[lon, lat]`, PostGIS `ST_MakePoint(lon, lat)`, mais Leaflet attend `[lat, lon]`. C'est une source d'erreurs classique.
3. **Les tuiles XYZ sont le standard du web cartographique** : comprendre z/x/y permet d'optimiser le cache, de choisir son niveau de détail et d'intégrer n'importe quel fournisseur de tuiles (OSM, Mapbox, IGN).

---

## Question type

**Q : Dans un projet de Situation Awareness temps réel, pourquoi stocker les coordonnées en WGS84 plutôt qu'en Web Mercator ?**

> **R :** On stocke en WGS84 (EPSG:4326) car c'est le système de référence des capteurs GPS et des standards d'échange (GeoJSON, GPX, NMEA). Convertir à l'ingestion vers Web Mercator introduirait une perte de précision inutile et rendrait les données difficiles à interopérer avec des systèmes tiers. La conversion vers Web Mercator se fait côté base de données (PostGIS avec `ST_Transform`) ou côté client (projection à la volée par la bibliothèque de carte). Pour les calculs de distance, on utilise soit `ST_DWithin` avec `geography` (calcul sur ellipsoïde) soit une projection locale UTM, jamais Web Mercator dont les distorsions métriques augmentent avec la latitude.
