# Docker Compose — Architecture Multi-Services

## Définition

**Docker Compose** est un outil de définition et de gestion d'applications multi-conteneurs via un fichier YAML. Il orchestre les dépendances entre services, configure les réseaux virtuels internes, gère la persistance des données via des volumes et standardise les environnements de développement/staging. Pour un projet Full-Stack/DevOps, c'est l'outil de référence pour reproductiblité et cohérence entre environnements.

---

## Structure complète — Projet Situation Awareness

```yaml
# docker-compose.yml — v3.9 (Compose spec)
name: situation-awareness

services:

  # ─── Base de données PostgreSQL + PostGIS ─────────────────────
  db:
    image: postgis/postgis:15-3.4
    container_name: sa_db
    restart: unless-stopped
    environment:
      POSTGRES_DB:       ${POSTGRES_DB:-situationdb}
      POSTGRES_USER:     ${POSTGRES_USER:-sa_user}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD requis}
    volumes:
      - postgres_data:/var/lib/postgresql/data   # persistance
      - ./db/init:/docker-entrypoint-initdb.d    # scripts SQL init (exécutés 1 seule fois)
    ports:
      - "5432:5432"   # exposer uniquement en dev (supprimer en prod)
    networks:
      - backend
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-sa_user} -d ${POSTGRES_DB:-situationdb}"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 30s

  # ─── Cache Redis ───────────────────────────────────────────────
  redis:
    image: redis:7-alpine
    container_name: sa_redis
    restart: unless-stopped
    command: redis-server --appendonly yes --requirepass ${REDIS_PASSWORD:-secret}
    volumes:
      - redis_data:/data
    networks:
      - backend
    healthcheck:
      test: ["CMD", "redis-cli", "--no-auth-warning", "-a", "${REDIS_PASSWORD:-secret}", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5

  # ─── Backend Django / Django Channels ─────────────────────────
  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: development          # multi-stage build
    container_name: sa_backend
    restart: unless-stopped
    env_file:
      - .env
    environment:
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}
      REDIS_URL:    redis://:${REDIS_PASSWORD}@redis:6379/0
      DJANGO_SETTINGS_MODULE: config.settings.development
    volumes:
      - ./backend:/app             # hot reload en dev
      - static_files:/app/static
      - media_files:/app/media
    ports:
      - "8000:8000"
    networks:
      - backend
      - frontend
    depends_on:
      db:
        condition: service_healthy   # attend que PostgreSQL soit prêt
      redis:
        condition: service_healthy
    command: >
      sh -c "python manage.py migrate --noinput &&
             python manage.py collectstatic --noinput &&
             daphne -b 0.0.0.0 -p 8000 config.asgi:application"
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/health/"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s

  # ─── Worker Celery (tâches asynchrones) ───────────────────────
  celery_worker:
    build:
      context: ./backend
      dockerfile: Dockerfile
      target: development
    container_name: sa_celery
    restart: unless-stopped
    env_file:
      - .env
    environment:
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db:5432/${POSTGRES_DB}
      REDIS_URL:    redis://:${REDIS_PASSWORD}@redis:6379/0
    volumes:
      - ./backend:/app
    networks:
      - backend
    depends_on:
      backend:
        condition: service_healthy
    command: celery -A config worker -l info --concurrency=4

  # ─── Frontend React / Vite ─────────────────────────────────────
  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
      target: development
    container_name: sa_frontend
    restart: unless-stopped
    environment:
      VITE_API_URL:       http://localhost/api
      VITE_WS_URL:        ws://localhost/ws
    volumes:
      - ./frontend:/app
      - /app/node_modules  # éviter d'écraser node_modules de l'hôte
    ports:
      - "5173:5173"
    networks:
      - frontend
    depends_on:
      - backend

  # ─── Reverse Proxy Nginx ───────────────────────────────────────
  nginx:
    image: nginx:1.25-alpine
    container_name: sa_nginx
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - static_files:/var/www/static:ro
      - media_files:/var/www/media:ro
      - ./certs:/etc/nginx/certs:ro    # certificats TLS
    networks:
      - frontend
    depends_on:
      backend:
        condition: service_healthy

# ─── Volumes persistants ────────────────────────────────────────
volumes:
  postgres_data:    # données PostgreSQL
  redis_data:       # données Redis (AOF)
  static_files:     # fichiers statiques Django
  media_files:      # uploads utilisateurs

# ─── Réseaux internes ───────────────────────────────────────────
networks:
  backend:          # db, redis, backend, celery (isolé du frontend)
    driver: bridge
  frontend:         # nginx, backend, frontend
    driver: bridge
```

---

## Volumes en détail

```yaml
volumes:
  # Volume nommé — géré par Docker (recommandé pour les données)
  postgres_data:
    driver: local
    driver_opts:
      type: none
      o: bind
      device: /data/postgres  # chemin hôte custom (optionnel)

  # Volume anonyme — lié à un conteneur, supprimé avec lui
  # (à éviter pour les données importantes)
```

```yaml
services:
  backend:
    volumes:
      # Bind mount — synchronise hôte ↔ conteneur (dev uniquement)
      - ./backend:/app

      # Volume nommé — persistance gérée par Docker
      - postgres_data:/var/lib/postgresql/data

      # Volume anonyme — node_modules isolé dans le conteneur
      - /app/node_modules

      # Mount en read-only
      - ./nginx/nginx.conf:/etc/nginx/nginx.conf:ro
```

---

## `depends_on` avec conditions

```yaml
# Compose v3.9+
depends_on:
  db:
    condition: service_healthy    # attend le healthcheck vert
  redis:
    condition: service_started    # attend juste le démarrage (sans healthcheck)
  migrations:
    condition: service_completed_successfully  # attend la fin d'un job
```

> ⚠️ Sans `condition: service_healthy`, `depends_on` attend seulement le démarrage du conteneur, pas que le service soit prêt. Le healthcheck est **obligatoire** pour les bases de données.

---

## Healthchecks

```yaml
healthcheck:
  test: ["CMD", "pg_isready", "-U", "postgres"]
  # ou test: ["CMD-SHELL", "curl -f http://localhost:8000/health || exit 1"]
  interval:     10s   # fréquence du test
  timeout:       5s   # délai max pour le test
  retries:        5   # nombre d'échecs avant UNHEALTHY
  start_period: 30s   # délai initial avant le premier test (démarrage lent)
```

**États :** `starting` → `healthy` / `unhealthy`

```bash
# Vérifier l'état d'un service
docker inspect sa_db | jq '.[0].State.Health'
docker ps  # colonne STATUS : "healthy", "unhealthy", "starting"
```

---

## Réseaux internes

```yaml
networks:
  backend:
    # Les services sur ce réseau se contactent par leur nom de service
    # backend → db:5432 (postgres)
    # backend → redis:6379

  frontend:
    # nginx → backend:8000
    # frontend → backend:8000 (API calls SSR)
```

**Communication inter-services :** utiliser le **nom du service** comme hostname.
```bash
# Dans le conteneur backend :
ping db        # ✅ fonctionne (même réseau)
ping redis     # ✅
ping nginx     # ❌ réseaux différents (si pas dans le réseau frontend)
```

---

## Commandes essentielles

```bash
# Démarrer tous les services (rebuild si changements)
docker compose up --build

# Démarrer en background
docker compose up -d

# Voir les logs en temps réel
docker compose logs -f backend
docker compose logs -f --tail=100 celery_worker

# Rebuilder un seul service
docker compose build backend
docker compose up -d --no-deps backend

# Exécuter une commande dans un conteneur
docker compose exec backend python manage.py createsuperuser
docker compose exec db psql -U sa_user -d situationdb

# Arrêter et supprimer les conteneurs (garder les volumes)
docker compose down

# Supprimer aussi les volumes (⚠️ perte de données)
docker compose down -v

# Voir l'état des services
docker compose ps

# Inspecter la config parsée
docker compose config
```

---

## Dockerfile multi-stage (backend)

```dockerfile
# backend/Dockerfile
FROM python:3.12-slim AS base
WORKDIR /app
RUN apt-get update && apt-get install -y \
    gdal-bin libgdal-dev gcc libpq-dev \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Stage développement — code monté en volume
FROM base AS development
COPY requirements-dev.txt .
RUN pip install --no-cache-dir -r requirements-dev.txt
CMD ["python", "manage.py", "runserver", "0.0.0.0:8000"]

# Stage production — code copié dans l'image
FROM base AS production
COPY . .
RUN python manage.py collectstatic --noinput
CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "4"]
```

```bash
# Builder un stage spécifique
docker build --target development -t sa_backend:dev ./backend
docker build --target production  -t sa_backend:prod ./backend
```

---

## Fichier `.env` (gitignore obligatoire)

```bash
# .env — NE PAS COMMITTER
POSTGRES_DB=situationdb
POSTGRES_USER=sa_user
POSTGRES_PASSWORD=ultra_secret_password_123!
REDIS_PASSWORD=redis_secret_456!
DJANGO_SECRET_KEY=django-insecure-xxxxx
DEBUG=True
ALLOWED_HOSTS=localhost,127.0.0.1
```

```yaml
# Référence dans compose
services:
  backend:
    env_file:
      - .env         # charge toutes les variables du fichier
    environment:
      # Override ou ajout de variables
      EXTRA_VAR: "valeur"
      # Syntaxe ${VAR:-defaut} : valeur par défaut si non défini
      PORT: ${PORT:-8000}
      # Syntaxe ${VAR:?message} : erreur si non défini
      SECRET_KEY: ${DJANGO_SECRET_KEY:?Définir DJANGO_SECRET_KEY dans .env}
```

---

## À retenir pour l'entretien

1. **`depends_on` + `condition: service_healthy` est la bonne pratique** : sans healthcheck, le backend peut démarrer avant que PostgreSQL soit prêt à accepter des connexions, causant des erreurs d'initialisation intermittentes. Le healthcheck `pg_isready` est simple et efficace.
2. **Réseau interne = communication par nom de service** : dans un Compose, `db:5432` est résolu automatiquement par le DNS Docker interne. Ne jamais utiliser `localhost` pour communiquer entre services — c'est une erreur commune qui fonctionne uniquement en mode host network.
3. **Multi-stage Dockerfile** : séparer les stages `development` et `production` permet d'avoir une image de dev avec les outils de debug (pytest, jupyter, etc.) et une image prod minimale (sans les outils, donc plus sécurisée et plus légère). Le `target` dans `docker-compose.yml` sélectionne le stage.

---

## Question type

**Q : Comment organiseriez-vous un `docker-compose.yml` pour un projet Situation Awareness avec Django, PostGIS, Redis, Celery et un frontend React ?**

> **R :** Je définirais 6 services : `db` (postgis/postgis:15), `redis` (redis:7-alpine), `backend` (Django+Daphne pour WebSocket), `celery_worker` (même image que backend, commande différente), `frontend` (Vite React) et `nginx` (reverse proxy). Les services `backend` et `celery_worker` partagent le même Dockerfile multi-stage avec `target: development`. `depends_on` avec `condition: service_healthy` sur `db` et `redis` garantit l'ordre de démarrage. Deux réseaux Docker : `backend` (db, redis, backend, celery) et `frontend` (nginx, backend, frontend) pour isoler les couches. Les variables sensibles (mots de passe) viennent d'un fichier `.env` gitignored. En prod, je remplacerais le bind mount `./backend:/app` par un COPY dans le Dockerfile pour une image immutable.
