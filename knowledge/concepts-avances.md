# Concepts Avancés — Performance, Architecture, Backend

## 1. `requestAnimationFrame` Batching

### Définition
`requestAnimationFrame` (rAF) est une API browser qui exécute un callback **juste avant le prochain rendu** (≈60 fps = toutes les 16.7ms). Le batching consiste à regrouper toutes les mises à jour DOM/canvas de la frame courante en un seul appel, évitant les re-renders multiples et les reflows inutiles.

### Exemple

```javascript
class Renderer {
  #pendingUpdates = new Map(); // uuid → feature
  #rafHandle = null;

  // Appelé potentiellement des centaines de fois par seconde (WebSocket)
  queueUpdate(unit) {
    this.#pendingUpdates.set(unit.uuid, unit);

    // Ne planifier qu'un seul rAF par frame
    if (!this.#rafHandle) {
      this.#rafHandle = requestAnimationFrame(() => this.#commit());
    }
  }

  #commit() {
    // Une seule mise à jour MapLibre, peu importe le nombre d'events reçus
    const fc = {
      type: 'FeatureCollection',
      features: [...this.#pendingUpdates.values()].map(toFeature)
    };
    map.getSource('units').setData(fc);

    this.#pendingUpdates.clear();
    this.#rafHandle = null;
  }
}

// Sans batching : 100 messages WebSocket/s → 100 setData/s → jank
// Avec batching : 100 messages WebSocket/s → 60 setData/s max → 60 fps stable
```

### Points clés
- `cancelAnimationFrame(handle)` pour annuler si nécessaire.
- Alternative : `setTimeout(fn, 0)` fonctionne mais ne se synchronise pas avec le refresh du display.
- Pour du heavy computing, préférer **Web Workers** + `postMessage` pour ne pas bloquer le thread principal.

---

## 2. SSE vs WebSocket

### Définition
**SSE (Server-Sent Events)** est un protocole HTTP/1.1 unidirectionnel (serveur → client) basé sur une connexion HTTP persistante et le format `text/event-stream`. **WebSocket** est un protocole bidirectionnel full-duplex qui upgrade une connexion HTTP via handshake. Le choix dépend du sens du flux et de la complexité du protocole.

### Comparaison

| Critère | **SSE** | **WebSocket** |
|---|---|---|
| Direction | Serveur → Client uniquement | Bidirectionnel |
| Protocole | HTTP/1.1 ou HTTP/2 | WS (upgrade HTTP) |
| Format | Texte (`data: ...\n\n`) | Binaire ou texte |
| Reconnexion auto | ✅ Natif (EventSource) | ❌ Manuelle |
| Load balancers | ✅ Compatible (HTTP standard) | ⚠️ Nécessite config (sticky session ou pub/sub) |
| Compression | ✅ gzip natif | ⚠️ Extension optionnelle |
| Cas d'usage | Flux événements unidirectionnel | Chat, jeux, collaboration temps réel |

### Exemple SSE (Django Channels / Django StreamingResponse)

```python
# Backend Django — endpoint SSE
import json
from django.http import StreamingHttpResponse
from django.views.decorators.http import require_GET

@require_GET
def stream_incidents(request):
    def event_generator():
        yield "retry: 3000\n\n"  # Reconnexion auto après 3s

        pubsub = redis_client.pubsub()
        pubsub.subscribe('incidents')

        for message in pubsub.listen():
            if message['type'] == 'message':
                data = message['data'].decode()
                yield f"event: incident_update\n"
                yield f"data: {data}\n\n"  # double \n = fin d'événement

    response = StreamingHttpResponse(
        event_generator(),
        content_type='text/event-stream'
    )
    response['Cache-Control'] = 'no-cache'
    response['X-Accel-Buffering'] = 'no'  # Nginx: désactiver le buffering
    return response
```

```javascript
// Frontend — EventSource (reconnexion automatique intégrée)
const es = new EventSource('/api/stream/incidents');

es.addEventListener('incident_update', (event) => {
  const incident = JSON.parse(event.data);
  liveMap.updateUnit(incident);
});

es.onerror = (err) => {
  console.error('SSE erreur, reconnexion automatique...', err);
  // EventSource se reconnecte automatiquement après le délai `retry`
};
```

### Exemple WebSocket (Django Channels)

```python
# consumers.py
import json
from channels.generic.websocket import AsyncWebsocketConsumer

class IncidentConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.room = "situation-room"
        await self.channel_layer.group_add(self.room, self.channel_name)
        await self.accept()

    async def disconnect(self, code):
        await self.channel_layer.group_discard(self.room, self.channel_name)

    async def receive(self, text_data):
        data = json.loads(text_data)
        # Broadcast à tous les clients connectés
        await self.channel_layer.group_send(self.room, {
            "type": "incident.update",
            "payload": data
        })

    async def incident_update(self, event):
        await self.send(json.dumps(event["payload"]))
```

---

## 3. Circuit Breaker

### Définition
Le **Circuit Breaker** est un pattern de résilience qui surveille les appels vers un service externe et les **court-circuite** (bloque immédiatement) si le taux d'échec dépasse un seuil. Cela évite qu'un service dégradé paralyse toute l'application et lui laisse le temps de récupérer.

### États

```
[CLOSED] ──────────── trop d'échecs ──────────► [OPEN]
   ▲                                               │
   │                                               │ timeout écoulé
   └─── test réussi ──── [HALF-OPEN] ◄────────────┘
```

### Exemple Python

```python
import time
from enum import Enum
from threading import Lock

class CircuitState(Enum):
    CLOSED    = "closed"      # Normal — requêtes passent
    OPEN      = "open"        # Bloqué — fail fast
    HALF_OPEN = "half_open"   # Test — une requête passe

class CircuitBreaker:
    def __init__(self, failure_threshold=5, timeout=60):
        self.failure_threshold = failure_threshold
        self.timeout = timeout
        self._failures = 0
        self._state = CircuitState.CLOSED
        self._opened_at = None
        self._lock = Lock()

    def call(self, func, *args, **kwargs):
        with self._lock:
            if self._state == CircuitState.OPEN:
                if time.time() - self._opened_at > self.timeout:
                    self._state = CircuitState.HALF_OPEN
                else:
                    raise Exception("Circuit OPEN — service indisponible")

        try:
            result = func(*args, **kwargs)
            self._on_success()
            return result
        except Exception as e:
            self._on_failure()
            raise

    def _on_success(self):
        with self._lock:
            self._failures = 0
            self._state = CircuitState.CLOSED

    def _on_failure(self):
        with self._lock:
            self._failures += 1
            if self._failures >= self.failure_threshold:
                self._state = CircuitState.OPEN
                self._opened_at = time.time()

# Usage
cb = CircuitBreaker(failure_threshold=5, timeout=30)

def appel_service_externe():
    cb.call(requests.get, "https://service.example.com/data", timeout=5)
```

**En production :** utiliser des librairies comme `pybreaker`, `resilience4j` (Java), ou Hystrix.

---

## 4. CQRS — Command Query Responsibility Segregation

### Définition
**CQRS** sépare les **opérations d'écriture (Commands)** des **opérations de lecture (Queries)** en deux modèles distincts, voire deux bases de données. Les Commands modifient l'état et ne retournent pas de données. Les Queries lisent l'état et ne le modifient pas. Cette séparation permet d'optimiser indépendamment les deux côtés.

### Exemple Django

```python
# commands.py — Écriture uniquement
from dataclasses import dataclass

@dataclass
class CreateIncidentCommand:
    titre: str
    severite: int
    lat: float
    lon: float
    operator_id: str

class IncidentCommandHandler:
    def handle_create(self, cmd: CreateIncidentCommand) -> str:
        incident = Incident.objects.create(
            id=uuid.uuid4(),
            titre=cmd.titre,
            severite=cmd.severite,
            position=Point(cmd.lon, cmd.lat, srid=4326),
            operator_id=cmd.operator_id
        )
        # Publier l'événement (event sourcing optionnel)
        publish_event("incident.created", incident.id)
        return str(incident.id)

# queries.py — Lecture uniquement (peut utiliser une DB réplica)
class IncidentQueryHandler:
    def get_active_in_bounds(self, bounds: dict) -> list:
        # Lecture depuis le réplica read-only
        return (
            Incident.objects
            .using('replica')  # connexion Django multi-DB
            .filter(statut='actif')
            .filter(position__within=bounds_to_polygon(bounds))
            .values('id', 'titre', 'severite', 'lat', 'lon')
        )

# views.py — Routing Command/Query
class IncidentView(View):
    def post(self, request):   # Command
        cmd = CreateIncidentCommand(**json.loads(request.body))
        incident_id = IncidentCommandHandler().handle_create(cmd)
        return JsonResponse({'id': incident_id}, status=201)

    def get(self, request):    # Query
        results = IncidentQueryHandler().get_active_in_bounds(request.GET)
        return JsonResponse({'features': list(results)})
```

**Bénéfices :** scalabilité (lire depuis réplicas), simplification du modèle (pas de God Object), compatibilité avec l'Event Sourcing.

---

## 5. N+1 Query, `select_related`, `prefetch_related`

### Définition
Le **problème N+1** survient quand on effectue 1 requête pour récupérer N objets, puis N requêtes supplémentaires pour accéder aux relations de chaque objet. Résultat : 1+N requêtes au lieu de 2. Django fournit `select_related` (JOIN SQL pour ForeignKey/OneToOne) et `prefetch_related` (requête séparée + join Python pour ManyToMany/reverse FK).

### Exemple du problème

```python
# ❌ N+1 : 1 requête pour les incidents + 1 par incident pour l'opérateur
incidents = Incident.objects.all()  # 1 requête
for inc in incidents:
    print(inc.operateur.nom)  # 1 requête par incident → N+1 !

# SQL généré :
# SELECT * FROM incidents;
# SELECT * FROM users WHERE id=1;
# SELECT * FROM users WHERE id=2;
# SELECT * FROM users WHERE id=3;
# ... x N incidents
```

### `select_related` — JOIN SQL (ForeignKey, OneToOne)

```python
# ✅ select_related : 1 seul JOIN SQL
incidents = Incident.objects.select_related('operateur', 'secteur__zone')

for inc in incidents:
    print(inc.operateur.nom)   # 0 requête supplémentaire
    print(inc.secteur.zone.nom) # 0 requête — traverse la FK chaînée

# SQL généré :
# SELECT incidents.*, users.*, sectors.*, zones.*
# FROM incidents
# LEFT JOIN users ON incidents.operateur_id = users.id
# LEFT JOIN sectors ON incidents.secteur_id = sectors.id
# LEFT JOIN zones ON sectors.zone_id = zones.id
```

### `prefetch_related` — 2 requêtes (ManyToMany, reverse FK)

```python
# ✅ prefetch_related : 2 requêtes + join Python
secteurs = Secteur.objects.prefetch_related('incidents', 'tags')

for secteur in secteurs:
    print(secteur.incidents.all())  # 0 requête — déjà prefetché
    print(secteur.tags.all())       # 0 requête

# SQL généré :
# SELECT * FROM secteurs;
# SELECT * FROM incidents WHERE secteur_id IN (1, 2, 3, ...);
# SELECT * FROM tags WHERE secteur_id IN (1, 2, 3, ...);
```

### `Prefetch` personnalisé

```python
from django.db.models import Prefetch

# Prefetch avec filtre et tri
incidents_actifs = Incident.objects.filter(statut='actif').order_by('-severite')

secteurs = Secteur.objects.prefetch_related(
    Prefetch('incidents', queryset=incidents_actifs, to_attr='incidents_actifs')
)

for s in secteurs:
    print(s.incidents_actifs)  # Seulement les actifs, déjà triés
```

### Détecter les N+1 avec `django-debug-toolbar` ou `django-silk`

```python
# settings.py
INSTALLED_APPS += ['debug_toolbar', 'silk']

# Ou détecter en code
import django.db
django.db.reset_queries()
# ... code à analyser
print(len(django.db.connection.queries))
for q in django.db.connection.queries:
    print(q['sql'])
```

---

## À retenir pour l'entretien

1. **rAF batching** élimine les re-renders superflus sur des cartes temps réel : sans lui, 100 messages WebSocket/seconde génèrent 100 appels `setData` dont 83 sont "perdus" entre deux frames — un gaspillage GPU évitable en 5 lignes.
2. **SSE pour les flux unidirectionnels, WebSocket pour la bidirectionnalité** : SSE est plus simple à déployer (HTTP standard, reconnexion automatique, proxy-friendly). WebSocket est nécessaire dès qu'on a besoin d'envoyer des commandes depuis le client (ACK, messages de contrôle).
3. **`select_related` vs `prefetch_related`** : retenir que `select_related` = JOIN SQL (ForeignKey, OneToOne), `prefetch_related` = 2 requêtes SQL + assemblage Python (ManyToMany, reverse FK). Confondre les deux ou ne pas les utiliser est une des causes les plus fréquentes de performances médiocres en Django.

---

## Question type

**Q : Décrivez comment vous éviteriez des problèmes de performance sur un endpoint Django qui retourne 500 incidents avec leurs opérateurs et leurs tags.**

> **R :** Trois actions immédiates. (1) **Éliminer les N+1** avec `Incident.objects.select_related('operateur').prefetch_related('tags')` — on passe de 1+500+500 requêtes à 3 requêtes. (2) **Paginer** : retourner 500 incidents d'un coup sans pagination est anti-scalable ; j'utilise un curseur sur `updated_at` plutôt qu'un OFFSET (qui se dégrade en O(n) sur PostgreSQL). (3) **Mettre en cache les résultats géospatiaux** : les requêtes PostGIS complexes peuvent être cachées 30-60s dans Redis avec un cache key incluant les bounds et les filtres. Si l'endpoint alimente une carte, je passe directement par `ST_AsGeoJSON` + `json_agg` en SQL pour éviter tout l'overhead de sérialisation ORM.
