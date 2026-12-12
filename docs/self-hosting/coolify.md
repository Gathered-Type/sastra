# Coolify

For a new installation use the [guided setup](../../setup/README.md) with `compose.coolify.yaml`. It includes PostgreSQL, migrations and a scheduler. Only route the app service.

Sastra runs well on [Coolify](https://coolify.io). Two options:

1. **Compose**: use `compose.coolify.yaml` as a Docker Compose
   resource and set the variables from `deploy/compose/.env.example` in the
   Coolify UI. Coolify handles HTTPS and the domain.
   For a managed database, use `deploy/compose/docker-compose.neon.yml`
   with the pooled and direct connection URLs from the [Neon guide](./neon.md).
2. **Dockerfile build pack** from a Git checkout of this repository, with a
   separate Coolify Postgres resource. For verified TLS to PostgreSQL, backups,
   scheduled tasks, and push notifications, see [DEPLOY.md](../../DEPLOY.md).

For the Dockerfile build pack, we recommend [Neon](./neon.md) if you want
managed Postgres. Set `DATABASE_URL` and `DATABASE_MIGRATION_URL` in Coolify
using the pooled and direct Neon connection strings from that guide.

For a Coolify-managed database, use PostgreSQL 18 or newer with pgvector.
Pin the tested PostgreSQL 18.6/pgvector 0.8.6 image from the Compose bundle.

Either way:

- Set `BETTER_AUTH_URL` to the exact public HTTPS URL.
- Only when no scheduler container is running, add one **Scheduled Task** that runs every minute:
  `curl -fsS -X POST "http://127.0.0.1:3000/api/cron/tick" -H "Authorization: Bearer $CRON_SECRET"`
- Use `/api/health` as the container healthcheck.
- Optional database backups use that same minute task. Set `BACKUP_S3_*` and
  see [Database backups](./database-backups.md). No extra Coolify task is required.

See [deployment updates](./updates.md) for handling long-lived PWA windows,
version skew, and rolling-deployment limits.
