# Synchronisation Offline-First

## Définition

L'architecture **offline-first** conçoit les applications pour fonctionner sans connexion réseau, en stockant les données localement et en synchronisant les changements dès que la connexion est rétablie. La clé est de rendre toutes les opérations **idempotentes** : appliquer la même opération plusieurs fois produit le même résultat, ce qui permet de rejouer des requêtes en cas d'échec sans corruption. Dans un contexte militaire/opérationnel (Situation Awareness), c'est critique : un agent de terrain doit pouvoir continuer à opérer même sans réseau.

---

## UUID — Identifiants sans coordination

```python
import uuid

# Génération côté client (offline)
record_id = str(uuid.uuid4())
# "a1b2c3d4-e5f6-4789-abcd-012345678901"

# Django — UUID comme clé primaire
from django.db import models

class Incident(models.Model):
    id         = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    titre      = models.CharField(max_length=200)
    updated_at = models.DateTimeField(auto_now=True)
    version    = models.PositiveIntegerField(default=1)  # pour la résolution de conflits

    class Meta:
        ordering = ['-updated_at']
```

**Pourquoi UUID ?** Les auto-incrément (1, 2, 3...) nécessitent une coordination avec la base de données pour éviter les doublons. Un UUID v4 est généré localement avec une probabilité de collision de 1/2¹²², négligeable en pratique.

---

## Idempotence

Une opération est **idempotente** si `f(f(x)) = f(x)`.

```python
# ❌ NON idempotent — rejouer = données corrompues
def ajouter_position(unit_id, lat, lon):
    positions.append({"unit": unit_id, "lat": lat, "lon": lon})

# ✅ Idempotent — rejouer = même résultat
def set_position(unit_id, lat, lon, timestamp):
    Position.objects.update_or_create(
        unit_id=unit_id,
        defaults={"lat": lat, "lon": lon, "updated_at": timestamp}
    )
```

**Règles pratiques :**
- `PUT /resources/{uuid}` est idempotent (remplace) ✅
- `POST /resources` (avec auto-id serveur) n'est pas idempotent ❌
- `POST /resources/{uuid}` avec UUID client est idempotent ✅
- Toujours inclure un `timestamp` pour les décisions de merge.

---

## `update_or_create` — Pattern Django

```python
from django.db import transaction
from django.utils import timezone

def sync_incident(payload: dict):
    """
    Reçoit un incident depuis un agent offline.
    Idempotent : appeler 2 fois avec les mêmes données = même résultat.
    """
    with transaction.atomic():
        incident, created = Incident.objects.update_or_create(
            id=payload['id'],          # recherche par UUID
            defaults={
                'titre':      payload['titre'],
                'severite':   payload['severite'],
                'position':   Point(payload['lon'], payload['lat'], srid=4326),
                'updated_at': payload['updated_at'],  # timestamp de l'origine
            }
        )
    return incident, created

# Bulk sync — traiter une liste de patches en une transaction
def bulk_sync(patches: list[dict]) -> dict:
    created_count = 0
    updated_count = 0
    errors = []

    for patch in patches:
        try:
            _, was_created = sync_incident(patch)
            if was_created:
                created_count += 1
            else:
                updated_count += 1
        except Exception as e:
            errors.append({"id": patch.get('id'), "error": str(e)})

    return {"created": created_count, "updated": updated_count, "errors": errors}
```

---

## Merge par timestamp — Last Write Wins (LWW)

Stratégie simple : la version avec le **timestamp le plus récent** gagne.

```python
from datetime import datetime

def merge_by_timestamp(local: dict, remote: dict) -> dict:
    """
    Retourne la version la plus récente.
    Suppose que les horloges sont synchronisées (NTP) ou qu'on utilise
    des horloges logiques (Lamport clock) pour comparer.
    """
    local_ts  = datetime.fromisoformat(local['updated_at'])
    remote_ts = datetime.fromisoformat(remote['updated_at'])

    if remote_ts > local_ts:
        return remote
    return local  # local plus récent (ou égal → on garde local)

# En base Django — ne mettre à jour que si plus récent
def smart_sync(payload: dict):
    try:
        existing = Incident.objects.get(id=payload['id'])
        incoming_ts = datetime.fromisoformat(payload['updated_at'])

        if incoming_ts > existing.updated_at.replace(tzinfo=None):
            # Remote est plus récent → on écrase
            for key, value in payload.items():
                if hasattr(existing, key):
                    setattr(existing, key, value)
            existing.save()
            return "updated"
        return "ignored"  # Local est plus récent

    except Incident.DoesNotExist:
        Incident.objects.create(**payload)
        return "created"
```

### Stratégies de résolution de conflits

| Stratégie | Description | Cas d'usage |
|---|---|---|
| **LWW** (Last Write Wins) | Timestamp le plus récent gagne | GPS tracking, positions |
| **Field-level merge** | Chaque champ a son propre timestamp | Formulaires complexes |
| **CRDT** | Structure de données convergente mathématiquement | Collaboration temps réel |
| **Human review** | Conflits flaggés pour validation manuelle | Données critiques |
| **Versioning** | Numéro de version + vector clocks | Systèmes distribués complexes |

---

## Retry avec Backoff Exponentiel

```python
import asyncio
import random
import logging

async def retry_with_backoff(
    func,
    max_retries: int = 5,
    base_delay: float = 1.0,
    max_delay: float = 60.0,
    jitter: bool = True
):
    """
    Retry avec backoff exponentiel + jitter.
    Délais : 1s, 2s, 4s, 8s, 16s (+ jitter aléatoire)
    """
    for attempt in range(max_retries):
        try:
            return await func()
        except (ConnectionError, TimeoutError) as e:
            if attempt == max_retries - 1:
                raise  # Dernière tentative échouée

            delay = min(base_delay * (2 ** attempt), max_delay)
            if jitter:
                delay *= (0.5 + random.random())  # ±50% de jitter

            logging.warning(
                f"Tentative {attempt + 1}/{max_retries} échouée: {e}. "
                f"Retry dans {delay:.1f}s..."
            )
            await asyncio.sleep(delay)

# Usage
async def sync_to_server(batch):
    async def do_sync():
        async with aiohttp.ClientSession() as session:
            resp = await session.post('/api/sync', json=batch, timeout=30)
            resp.raise_for_status()
            return await resp.json()

    return await retry_with_backoff(do_sync, max_retries=5)
```

**Pourquoi le jitter ?** Sans jitter, tous les clients offline qui se reconnectent simultanément (ex: retour réseau après coupure) retentent en même temps → thundering herd. Le jitter étale les tentatives.

---

## Architecture complète offline-first

```
┌─────────────────────────────────────────────┐
│               Agent Terrain                  │
│                                             │
│  [Action Utilisateur]                       │
│         ↓                                   │
│  [IndexedDB / SQLite local]  ← stockage     │
│         ↓                                   │
│  [Queue de sync] ←──── retry + backoff      │
│         ↓                                   │
│  [Network detector]                         │
└─────────────┬───────────────────────────────┘
              │ (online seulement)
              ↓ HTTPS / WebSocket
┌─────────────────────────────────────────────┐
│               Serveur Central                │
│                                             │
│  POST /api/sync  ←── idempotent             │
│         ↓                                   │
│  [update_or_create + timestamp merge]       │
│         ↓                                   │
│  [PostgreSQL + PostGIS]                     │
│         ↓                                   │
│  [Broadcast SSE/WS → autres clients]        │
└─────────────────────────────────────────────┘
```

---

## Implémentation côté client (JavaScript)

```javascript
class OfflineSyncQueue {
  #queue = [];
  #syncing = false;

  constructor() {
    // Restaurer la queue depuis localStorage au démarrage
    const saved = localStorage.getItem('sync-queue');
    if (saved) this.#queue = JSON.parse(saved);

    window.addEventListener('online', () => this.#flush());
  }

  enqueue(operation) {
    const item = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...operation
    };
    this.#queue.push(item);
    this.#persist();

    if (navigator.onLine) this.#flush();
  }

  async #flush() {
    if (this.#syncing || this.#queue.length === 0) return;
    this.#syncing = true;

    const batch = [...this.#queue];
    try {
      await retryWithBackoff(() =>
        fetch('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ patches: batch })
        }).then(r => { if (!r.ok) throw new Error(r.statusText); })
      );

      // Succès — vider les items traités
      this.#queue = this.#queue.filter(
        item => !batch.find(b => b.id === item.id)
      );
      this.#persist();
    } finally {
      this.#syncing = false;
    }
  }

  #persist() {
    localStorage.setItem('sync-queue', JSON.stringify(this.#queue));
  }
}
```

---

## À retenir pour l'entretien

1. **UUID côté client + `update_or_create` = fondation de l'idempotence** : le client génère l'identifiant avant de contacter le serveur, ce qui permet de rejouer la même requête sans créer de doublons. C'est le pattern le plus simple et le plus efficace.
2. **Last Write Wins (timestamp) suffisit pour la plupart des cas** : pour des données comme des positions GPS ou des statuts d'unités, LWW est optimal. Pour des données collaboratives complexes (texte, counters), envisager les CRDTs.
3. **Backoff exponentiel + jitter** est obligatoire en production pour éviter le thundering herd lors des reconnexions massives — sans jitter, une coupure réseau de 30 secondes peut créer un pic de charge catastrophique au retour.

---

## Question type

**Q : Un agent de terrain perd la connexion pendant 2 heures et génère 47 mises à jour d'incidents. Comment synchronisez-vous sans doublons ni perte de données ?**

> **R :** L'agent stocke chaque mise à jour dans une queue persistante (SQLite local / IndexedDB) avec un UUID généré côté client et un timestamp ISO 8601. Quand la connexion revient, il envoie un batch POST `/api/sync` avec tous les patches. Le serveur traite chaque patch avec `update_or_create(id=uuid, defaults={...})` — si l'entrée existe déjà (ex: une tentative précédente avait réussi partiellement), elle est mise à jour uniquement si le timestamp entrant est plus récent. La requête est donc idempotente : rejouer le batch 3 fois donne le même résultat. En cas d'échec HTTP, le client utilise un retry avec backoff exponentiel (1s, 2s, 4s...) et un jitter pour éviter la tempête de reconnexions simultanées.
