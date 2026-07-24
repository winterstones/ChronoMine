# 📚 Knowledge Base — Entretien RUAG (24 août 2026)

Poste : **Full-Stack / DevOps** — Berne  
Projet : Carte interactive de Situation Awareness (GIS, temps réel, agents distribués)

---

## Fiches disponibles

| Fiche | Thèmes couverts | Priorité |
|---|---|---|
| [gis-fondamentaux.md](./gis-fondamentaux.md) | WGS84, EPSG:4326/3857, projections, tuiles XYZ, CRS, pyproj | 🔴 Critique |
| [geojson.md](./geojson.md) | Spec RFC 7946, Point/LineString/Polygon/MultiX/Feature/FeatureCollection, properties | 🔴 Critique |
| [maplibre-gl-js.md](./maplibre-gl-js.md) | Map, addSource, addLayer, setFilter, flyTo, events, vs Leaflet/OpenLayers | 🔴 Critique |
| [postgis.md](./postgis.md) | geometry/geography, ST_AsGeoJSON, ST_DWithin, ST_MakePoint, SRID 4326, index GIST | 🔴 Critique |
| [sync-offline-first.md](./sync-offline-first.md) | UUID, idempotence, update_or_create, LWW, retry+backoff, thundering herd | 🟡 Important |
| [concepts-avances.md](./concepts-avances.md) | rAF batching, SSE vs WebSocket, Circuit Breaker, CQRS, N+1/select_related | 🟡 Important |
| [docker-compose.md](./docker-compose.md) | Multi-services, volumes, depends_on+healthcheck, réseaux, multi-stage Dockerfile | 🟢 Solide |

---

## Cheat Sheet rapide

### Pièges classiques
- GeoJSON → `[lon, lat]` / Leaflet → `[lat, lon]` / PostGIS → `ST_MakePoint(lon, lat)` ⚠️
- `geometry` sans SRID → distances en degrés (pas des mètres)
- `depends_on` sans `condition: service_healthy` → race condition au démarrage
- `select_related` pour FK/O2O, `prefetch_related` pour M2M/reverse FK
- Sans `requestAnimationFrame`, 100 WS events/s → 100 `setData` → jank GPU

### Stack recommandée (projet SA)
```
Frontend : React + MapLibre GL JS + Vite
Backend  : Django + Django Channels (ASGI) + DRF + GeoDjango
DB       : PostgreSQL 15 + PostGIS 3.4
Cache    : Redis 7
Queue    : Celery + Redis
Proxy    : Nginx
Infra    : Docker Compose (dev) → Kubernetes (prod)
Temps réel : SSE (flux carte) + WebSocket (commandes bidirectionnelles)
```

### Questions types probables en entretien
1. *Expliquez la différence entre `geometry` et `geography` dans PostGIS*
2. *Comment gérez-vous 500 positions GPS en temps réel sur une carte ?*
3. *Qu'est-ce que l'idempotence et pourquoi est-ce crucial en offline-first ?*
4. *SSE ou WebSocket pour un flux de Situation Awareness ?*
5. *Comment évitez-vous les N+1 queries dans une API cartographique Django ?*
6. *Expliquez le Circuit Breaker pattern*
7. *Comment structurez-vous un docker-compose.yml pour ce type de projet ?*

---

## Roadmap de révision suggérée

```
J-31 (aujourd'hui) : GIS fondamentaux + GeoJSON + MapLibre
J-28              : PostGIS (pratiquer en SQL)
J-25              : Sync offline + CQRS + Circuit Breaker
J-22              : Docker Compose (monter le projet localement)
J-15              : Exercices pratiques : mini-carte temps réel
J-7               : Révision générale + questions types
Veille (J-1)      : Relire les sections "À retenir" + "Question type"
```
