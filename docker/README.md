# Docker Configuration & Environment Variables

This document describes the environment variables used by the CRADLE
application when running in Docker. These variables control critical settings
for the application’s behavior, database connectivity, email configuration, and
more.

---

## Table of Contents

- [Environment Variables](#environment-variables)
  - [Application Settings](#application-settings)
  - [Database Configuration](#database-configuration)
  - [MinIO Configuration](#minio-configuration)
  - [Additional Settings](#additional-settings)
  - [Email Configuration](#email-configuration)
- [Moving the database from PostgreSQL 16 to 19](#moving-the-database-from-postgresql-16-to-19)

---

## Environment Variables

### Application Settings

| Variable      | Type    | Default Value                                  | Description                                        |
|---------------|---------|------------------------------------------------|----------------------------------------------------|
| `SENTRY_DSN`  | String  | `""` (empty string)                            | DSN for Sentry error tracking.                     |
| `SENTRY_ENVIRONMENT` | String | `"production"` | Environment name attached to Sentry events, such as `staging`. |
| `SECRET_KEY`  | String  | None (required)                                | Django secret key. The app refuses to start without it. |
| `DEBUG`       | Boolean | `False`                                        | Enable or disable Django debug mode.               |
| `ALLOWED_HOSTS`| List   | `["localhost", "127.0.0.1"]`                     | List of hosts allowed to access the application.   |
| `CSRF_TRUSTED_ORIGINS` | List | `FRONTEND_URL`, `"http://localhost"`, `"http://127.0.0.1"` | Trusted origins for CSRF protection.               |
| `TRUSTED_PROXY_COUNT` | Integer | `1` | Reverse proxies in front of the backend that append to `X-Forwarded-For`. The client address (for rate limits and session IPs) is taken that many hops from the end; `0` ignores the header. `docker-compose.prod.yml` sets `2` (outer TLS proxy + bundled nginx). |

### Database Configuration

| Variable   | Type   | Default Value                           | Description                            |
|------------|--------|-----------------------------------------|----------------------------------------|
| `DB_ENGINE`| String | `"django.contrib.gis.db.backends.postgis"` | Django database engine to use.         |
| `DB_NAME`  | String | `"cradle"`                              | Name of the database.                  |
| `DB_USER`  | String | `"postgres"`                            | Database user name.                    |
| `DB_PASSWORD` | String | `"postgres"`                        | Database password.                     |
| `DB_HOST`  | String | `"localhost"`                           | Database host address.                 |
| `DB_PORT`  | String | `"5432"`                                | Database port.                         |

### MinIO Configuration

| Variable             | Type    | Default Value      | Description                                         |
|----------------------|---------|--------------------|-----------------------------------------------------|
| `MINIO_ENDPOINT`     | String  | `"localhost:9000"` | MinIO server endpoint.                              |
| `MINIO_ROOT_USER`    | String  | `"admin"`          | Access key for MinIO.                               |
| `MINIO_ROOT_PASSWORD`| String  | `"cradle_minio"`   | Secret key for MinIO.                               |
| `MINIO_SECURE`       | Boolean | `False`            | Use HTTPS when connecting to MinIO.               |
| `MINIO_BACKEND_URL`  | String  | *(See settings)*   | URL to access the MinIO backend (inherited from settings). |

### Additional Settings

| Variable                     | Type    | Default Value | Description                                                           |
|------------------------------|---------|---------------|-----------------------------------------------------------------------|
| `STATIC_URL`                 | String  | `"static/"`   | URL path for serving static files.                                    |
| `FRONTEND_URL`               | String  | `"http://localhost:5173"` | URL for the frontend application.                             |
| `DIGEST_TRUSTED_FILE_HOSTS`  | List    | `[]`          | Hosts a CRADLE report import may download files from even when they resolve to private addresses (e.g. a peer instance on an internal network). Files on any other private address are refused. |
| `OAUTH_PROVIDERS`            | JSON    | `{}`          | OpenID Connect providers users can link and sign in with, such as Keycloak. See `.env.prod.example` for the format. |
| `OAUTH_REDIRECT_URI_WHITELIST` | List  | `CORS_ALLOWED_ORIGINS` | Origins the OAuth redirect URI may point to. `docker-compose.prod.yml` sets `https://${CRADLE_HOST}`. |

### Task Queue & Caching

| Variable              | Type   | Default Value | Description                                 |
|-----------------------|--------|---------------|---------------------------------------------|
| `RABBITMQ_URL`           | String | `None`        | URL for RabbitMQ (for Celery tasks).         |
| `REDIS_URL`           | String | `None`        | URL for Redis (Celery result backend and Channels layer). |
| `REDIS_CACHE_URL`     | String | `None`        | URL for the cache all backend processes share (settings, rate limits), on its own Redis database: clearing the cache empties that database. Unset, each process keeps its own cache, so a settings change reaches the others only after 5 minutes. The compose files set `redis://redis:6379/1`. |

> If RABBITMQ_URL is not set, REDIS_URL is used as fallback

### Email Configuration

| Variable                     | Type    | Default Value | Description                                           |
|------------------------------|---------|---------------|-------------------------------------------------------|
| `NOCHECK_EMAIL_SSL`          | Boolean | `False`       | Disables SSL checks for email; alters the email backend.|
| `EMAIL_HOST`                 | String  | `None`        | SMTP server host for sending emails.                  |
| `EMAIL_PORT`                 | Integer | `-1`          | SMTP server port.                                     |
| `EMAIL_HOST_USER`            | String  | `None`        | SMTP server username.                                 |
| `DEFAULT_FROM_EMAIL`         | String  | `None`        | Default sender email address.                         |
| `EMAIL_HOST_PASSWORD`        | String  | `None`        | SMTP server password.                                 |
| `EMAIL_USE_TLS`              | Boolean | `False`       | Use TLS for SMTP connection.                          |


### Worker & Celery Settings

| Variable              | Type    | Default Value                                  | Description                                                           |
|-----------------------|---------|------------------------------------------------|-----------------------------------------------------------------------|
| `CELERY_QUEUES`       | String  | `"email,notes,graph,publish,access,enrich,digest,files,cleanup"` | Comma-separated list of Celery task queues (see `cradle/celery.py` `task_routes`). The compose files run `enrich` in a separate `enricher` service, the only one given the Docker socket. |
| `CELERY_CONCURRENCY`  | Integer | `4`                                            | Number of concurrent Celery worker threads per process.               |
| `NUM_WORKERS`         | Integer | `12`                                           | Number of Gunicorn worker processes.                                  |

---

## Moving the database from PostgreSQL 16 to 19

Cradle 3.0 runs PostgreSQL 19 (`pgrouting/pgrouting:19-3.7-4.0`). Cradle 2.x and earlier 3.0 builds ran PostgreSQL 16, and 19 can't read a version 16 data directory, so the data has to be dumped and restored. The volume is now mounted at `/var/lib/postgresql` instead of `/var/lib/postgresql/data`. If a 3.0 compose file's volume still holds version 16 data, its database container exits with `Error: in 18+, these Docker images are configured to store database data in a format...`.

1. Stop the old Cradle, database included, with `docker compose -f <its compose file> down`. Step 2 starts its own copy of the old database, and PostgreSQL doesn't notice if another container is still using the same files. Then find the database volume. Cradle 2.x's `docker-compose.demo.yml` names it after the checkout's directory, for example `cradle_postgres_data`. The 3.0 compose files use `cradle-prod_postgres_data`, `cradle-demo_postgres_data` and `cradle-dev_postgres_data`.

   ```sh
   docker volume ls --filter name=postgres_data
   ```

2. Dump the database with the image the old setup ran. That is `pgrouting/pgrouting:16-3.5-3.7` for Cradle 2.x and `pgrouting/pgrouting:16-3.5-4.0` for earlier 3.0 builds. Put your volume in place of `cradle_postgres_data`:

   ```sh
   docker run -d --name cradle-pg16 -v cradle_postgres_data:/var/lib/postgresql/data pgrouting/pgrouting:16-3.5-3.7
   docker exec cradle-pg16 sh -c 'until pg_isready -q; do sleep 1; done'
   docker exec cradle-pg16 pg_dump -U cradle -d cradle -Fc > cradle-pg16.dump
   docker stop cradle-pg16 && docker rm cradle-pg16
   docker run --rm -i pgrouting/pgrouting:19-3.7-4.0 pg_restore --list < cradle-pg16.dump > /dev/null && echo "dump OK"
   ```

3. Go on only if step 2 printed `dump OK`. Then remove the volume your 3.0 compose file uses, so that PostgreSQL 19 starts on an empty one. That volume is either the old volume itself or a database that 3.0 created at its first start. For `docker-compose.prod.yml`:

   ```sh
   docker compose -f docker-compose.prod.yml down
   docker volume rm cradle-prod_postgres_data
   ```

   A volume from 2.x has a different name, so it stays. It is your way back to 2.x.

4. Start the 3.0 database on its own, restore the dump, then start Cradle. If you run the demo or dev file, use its name instead:

   ```sh
   docker compose -f docker-compose.prod.yml up -d --wait postgres
   docker compose -f docker-compose.prod.yml exec -T postgres pg_restore -U cradle -d cradle --exit-on-error < cradle-pg16.dump
   docker compose -f docker-compose.prod.yml up -d
   ```

The restore moves PostGIS and pgRouting to their new versions, and Cradle applies its own migrations when it starts. Keep `cradle-pg16.dump` until you are sure you won't go back.
