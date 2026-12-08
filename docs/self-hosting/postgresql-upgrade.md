# PostgreSQL requirements

Sastra requires **PostgreSQL 18 or newer** with the `vector` extension.
Startup and migration checks verify the database version before proceeding.

The [Docker Compose bundle](./compose.md) pins PostgreSQL 18.6 and pgvector
0.8.6 for Intel and ARM. Its data volume mounts at `/var/lib/postgresql`, with
`PGDATA=/var/lib/postgresql/18/docker`.

For managed Postgres, select PostgreSQL 18. The provider controls minor patch
availability. See the [Neon guide](./neon.md) for pooled runtime connections,
direct migration connections, and verified TLS.

Check the server and extension versions with:

```sql
SHOW server_version;
SELECT extversion FROM pg_extension WHERE extname = 'vector';
```

Sastra's migrations enable the extension automatically. The migration role
must have permission to create it, and the server must provide pgvector.
See the [self-hosting guides](./README.md) for installation and configuration.

## Upgrade a PostgreSQL 17 Compose installation

The `v0.1.0` bundle used PostgreSQL 17. Upgrade the database before starting
the 0.9.2 app or migration service. PostgreSQL 18 needs a fresh data volume and
a logical restore. Keep your existing Compose project name and file storage.

Run these commands from the installation directory. Use the same `-p` project
name on each command if you set one originally. The bundled database and role
are both named `sastra`. For a managed or custom database, follow its
provider's PostgreSQL 18 upgrade procedure, including pgvector and any roles
or grants you manage separately.

### Dump the old database

Save the original Compose file. Stop the app and any separate runners that can
write to Sastra. Leave PostgreSQL 17 running until the dump is complete.

```sh
cp docker-compose.yml compose.pg17.yml
docker compose -f compose.pg17.yml stop app migrate
docker compose -f compose.pg17.yml exec -T postgres \
  pg_dump -U sastra -d sastra --format=custom --no-owner --no-privileges > sastra-pg17.dump
test -s sastra-pg17.dump
docker compose -f compose.pg17.yml stop postgres
```

Keep the dump and the original PostgreSQL 17 volume. The dump contains the
whole Sastra database, including the migration ledger. Uploaded files remain
in their file bucket.

### Restore to PostgreSQL 18

Replace `docker-compose.yml` with the [0.9.2 Compose bundle](https://github.com/Gathered-Type/sastra/releases/tag/v0.9.2).
Keep any necessary local settings. The new bundle uses a separate
`pgdata18` volume. Use an empty PostgreSQL 18 database. If you previously
used that volume for a test, select a fresh volume before restoring.

```sh
docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore -U sastra -d sastra \
  --no-owner --no-privileges --exit-on-error --single-transaction < sastra-pg17.dump
docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U sastra -d sastra \
  -c 'SHOW server_version' \
  -c "SELECT extversion FROM pg_extension WHERE extname = 'vector'" \
  -c 'SELECT count(*) AS applied_migrations FROM drizzle.__drizzle_migrations'
```

Confirm PostgreSQL reports version 18 and that the extension and migration
ledger are present. Check your workspace data before opening the app to
writes. Set `SASTRA_TAG=0.9.2` and [apply the app upgrade](./compose.md#apply-the-upgrade).
The migration service reads the restored ledger and runs the remaining
Sastra migrations.

If the restore fails, keep the app stopped and retry into an empty PostgreSQL
18 database. Before the upgraded app receives writes, you can start the old
Compose file and old app against the preserved PostgreSQL 17 volume. Retain
the dump and old volume until you have verified the upgrade and your backups.
