# PostGIS — Extension Spatiale PostgreSQL

## Définition

**PostGIS** est une extension de PostgreSQL qui ajoute des types de données géométriques, des index spatiaux et plus de 300 fonctions SQL pour manipuler des données géoréférencées. Elle transforme PostgreSQL en un véritable SIG serveur capable de stocker des polygones, calculer des distances réelles sur ellipsoïde et générer du GeoJSON directement en SQL. PostGIS est la référence open-source pour le stockage spatial backend.

---

## Installation

```bash
# Sur Ubuntu/Debian
sudo apt-get install postgresql-15-postgis-3

# Activer dans la base de données
psql -U postgres -d madb -c "CREATE EXTENSION IF NOT EXISTS postgis;"
psql -U postgres -d madb -c "CREATE EXTENSION IF NOT EXISTS postgis_topology;"

# Vérifier la version
SELECT PostGIS_Version();
-- "3.4 USE_GEOS=1 USE_PROJ=1 USE_STATS=1"
```

```dockerfile
# Docker — image officielle avec PostGIS
FROM postgis/postgis:15-3.4
ENV POSTGRES_DB=situationdb
ENV POSTGRES_USER=sa_user
ENV POSTGRES_PASSWORD=secret
```

---

## Types de données

### `geometry` vs `geography`

| | `geometry` | `geography` |
|---|---|---|
| Calcul | Plan 2D (coordonnées cartésiennes) | Surface terrestre (ellipsoïde WGS84) |
| Unité par défaut | Unité du CRS (mètres pour EPSG:3857, degrés pour 4326) | **Mètres** (toujours) |
| Précision distances | Approchée (surtout loin de l'équateur) | Exacte sur ellipsoïde |
| Performances | Plus rapide | ~10-20% plus lent |
| Recommandation | Calculs locaux, tuiles, polygones | Distances réelles, `DWithin` mondial |

```sql
-- geometry avec SRID
position geometry(Point, 4326)

-- geography (toujours WGS84 implicitement)
position geography(Point, 4326)
```

### Types géométriques

```sql
geometry(Point, 4326)        -- point
geometry(LineString, 4326)   -- ligne
geometry(Polygon, 4326)      -- polygone
geometry(MultiPoint, 4326)
geometry(MultiLineString, 4326)
geometry(MultiPolygon, 4326)
geometry(GeometryCollection, 4326)
geometry                     -- type générique
```

---

## Création de tables

```sql
-- Table d'incidents géolocalisés
CREATE TABLE incidents (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    titre       TEXT NOT NULL,
    severite    INT CHECK (severite BETWEEN 1 AND 5),
    statut      TEXT DEFAULT 'actif',
    position    geometry(Point, 4326) NOT NULL,
    zone        geometry(Polygon, 4326),
    created_at  TIMESTAMPTZ DEFAULT NOW(),
    updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Index spatial GIST (obligatoire pour les performances)
CREATE INDEX idx_incidents_position ON incidents USING GIST (position);
CREATE INDEX idx_incidents_zone ON incidents USING GIST (zone);

-- Index classique pour les filtres
CREATE INDEX idx_incidents_statut ON incidents (statut);
CREATE INDEX idx_incidents_updated ON incidents (updated_at DESC);
```

---

## Fonctions clés

### `ST_MakePoint(lon, lat)` — Créer un point

```sql
-- Créer un point WGS84
SELECT ST_SetSRID(ST_MakePoint(7.4474, 46.9481), 4326);

-- Avec altitude
SELECT ST_SetSRID(ST_MakePoint(7.4474, 46.9481, 540.0), 4326);

-- Insérer un incident
INSERT INTO incidents (titre, severite, position)
VALUES (
    'Incident Alpha',
    3,
    ST_SetSRID(ST_MakePoint(7.4474, 46.9481), 4326)
);
```

---

### `ST_GeomFromText(wkt, srid)` — Depuis WKT

```sql
-- Point depuis WKT (Well-Known Text)
SELECT ST_GeomFromText('POINT(7.4474 46.9481)', 4326);

-- Polygon depuis WKT
SELECT ST_GeomFromText(
    'POLYGON((7.42 46.93, 7.47 46.93, 7.47 46.97, 7.42 46.97, 7.42 46.93))',
    4326
);

-- LineString
SELECT ST_GeomFromText('LINESTRING(7.4 46.9, 7.5 47.0, 7.6 47.1)', 4326);
```

---

### `ST_AsGeoJSON(geom)` — Exporter en GeoJSON

```sql
-- Geometry → JSON
SELECT ST_AsGeoJSON(position) FROM incidents LIMIT 1;
-- {"type":"Point","coordinates":[7.4474,46.9481]}

-- Construire une FeatureCollection complète en SQL
SELECT json_build_object(
    'type', 'FeatureCollection',
    'features', json_agg(
        json_build_object(
            'type', 'Feature',
            'id', id,
            'geometry', ST_AsGeoJSON(position)::json,
            'properties', json_build_object(
                'titre', titre,
                'severite', severite,
                'statut', statut,
                'updated_at', updated_at
            )
        )
    )
) AS geojson
FROM incidents
WHERE statut = 'actif';
```

---

### `ST_DWithin(geom_a, geom_b, distance)` — Rayon de recherche

```sql
-- Incidents dans un rayon de 5 km autour de Berne
-- Avec geography (distance en mètres, calcul ellipsoïdal)
SELECT id, titre, severite,
       ST_Distance(
           position::geography,
           ST_SetSRID(ST_MakePoint(7.4474, 46.9481), 4326)::geography
       ) AS distance_m
FROM incidents
WHERE ST_DWithin(
    position::geography,
    ST_SetSRID(ST_MakePoint(7.4474, 46.9481), 4326)::geography,
    5000  -- 5 km en mètres
)
ORDER BY distance_m;
```

---

### `ST_Transform(geom, target_srid)` — Reprojection

```sql
-- Convertir WGS84 → Web Mercator pour calculs en mètres avec geometry
SELECT ST_Transform(position, 3857) FROM incidents;

-- Calculer une buffer de 1 km avec geometry (en projetant d'abord)
SELECT ST_Transform(
    ST_Buffer(ST_Transform(position, 3857), 1000),
    4326
) AS zone_buffer
FROM incidents;
```

---

### Autres fonctions utiles

```sql
-- Distance entre deux points (geography = mètres)
SELECT ST_Distance(
    ST_SetSRID(ST_MakePoint(7.4474, 46.9481), 4326)::geography,
    ST_SetSRID(ST_MakePoint(8.5417, 47.3769), 4326)::geography
) AS dist_m;  -- ≈ 122 000 m

-- Vérifier si un point est dans un polygone
SELECT ST_Contains(zone, position) FROM incidents WHERE id = 'xxx';

-- Bounding box d'une géométrie
SELECT ST_Envelope(zone) FROM incidents;

-- Centroïde d'un polygone
SELECT ST_Centroid(zone) FROM incidents;

-- Aire d'un polygone (geography → m²)
SELECT ST_Area(zone::geography) / 1e6 AS area_km2 FROM incidents;

-- Union de polygones
SELECT ST_Union(zone) FROM zones_control WHERE secteur = 'Nord';

-- Intersection
SELECT ST_Intersection(zone_a, zone_b) FROM ...;

-- Simplifier une géométrie (pour les zooms éloignés)
SELECT ST_Simplify(zone, 0.001) FROM incidents;  -- tolérance en degrés
```

---

## SRID 4326 — Points essentiels

- **SRID** = Spatial Reference ID, identifiant EPSG.
- **4326** = WGS84, le système GPS mondial.
- Toujours spécifier le SRID à la création (`ST_SetSRID`) et en stockage (`geometry(Point, 4326)`).
- `ST_SRID(geom)` retourne le SRID d'une géométrie.
- Les comparaisons spatiales entre géométries de SRID différents lèvent une erreur.

---

## PostGIS avec Django GeoDjango

```python
from django.contrib.gis.db import models
from django.contrib.gis.geos import Point, Polygon
from django.contrib.gis.measure import D

class Incident(models.Model):
    titre    = models.CharField(max_length=200)
    position = models.PointField(srid=4326)         # geometry(Point,4326)
    zone     = models.PolygonField(srid=4326, null=True)

# Requête spatiale Django
berne = Point(7.4474, 46.9481, srid=4326)
incidents_proches = Incident.objects.filter(
    position__dwithin=(berne, D(km=5))
).distance(berne).order_by('distance')

# Sérialisation GeoJSON via DRF + rest_framework_gis
from rest_framework_gis.serializers import GeoFeatureModelSerializer

class IncidentSerializer(GeoFeatureModelSerializer):
    class Meta:
        model = Incident
        geo_field = 'position'
        fields = ['id', 'titre', 'severite', 'statut']
```

---

## À retenir pour l'entretien

1. **`geography` pour les distances réelles, `geometry` pour les calculs de polygones** : utiliser `geography` avec `ST_DWithin` garantit des distances en mètres exactes sur ellipsoïde ; utiliser `geometry` sans reprojection pour des distances donne des résultats en degrés (≈ 111 km par degré à l'équateur, moins ailleurs).
2. **L'index GIST est obligatoire** : sans `CREATE INDEX ... USING GIST`, `ST_DWithin` et `ST_Contains` font un scan séquentiel — catastrophique sur des millions de features. L'index transforme ces requêtes en O(log n).
3. **`ST_AsGeoJSON` + `json_agg` = API GeoJSON sans ORM** : construire une `FeatureCollection` directement en SQL évite de rapatrier des milliers de lignes en Python pour les sérialiser — gain de 10x sur les perfs d'un endpoint cartographique.

---

## Question type

**Q : Vous avez 1 million de points GPS en base. Comment optimisez-vous une requête "tous les incidents dans un rayon de 10 km autour d'une position" ?**

> **R :** Trois étapes : (1) **Index GIST** sur la colonne `geography` — PostGIS l'utilise automatiquement pour `ST_DWithin`. (2) Utiliser le type **`geography`** plutôt que `geometry` : `ST_DWithin(position::geography, ref::geography, 10000)` utilise directement des mètres et l'index. (3) **Filtres composites** : ajouter un index B-tree sur `statut` et un `WHERE statut = 'actif'` pour réduire le scan spatial. En production, j'ajouterais du **partitionnement par zone géographique** (bounding boxes) et un cache Redis de 30 secondes pour les requêtes répétitives. Avec un bon index GIST, PostgreSQL réduit la recherche à une fraction de la table via un R-tree interne.
