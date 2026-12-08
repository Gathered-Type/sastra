# Database backups

A super admin can save a copy of the whole PostgreSQL database from
**Settings → Backups**. The copy is a PostgreSQL custom-format dump in a
private S3-compatible bucket. Uploaded files stay in the file bucket. This
page does not download or restore a backup.

Leave the backup variables unset until the bucket is ready. The app builds,
starts, and passes its tests without them. Scheduled backups do nothing, and
**Back up now** stays off, until all four required variables are set.

## Backup storage

Create a **private bucket that is not the file bucket**. Give Sastra a token
that can use only that bucket (`PutObject`, `GetObject`, `ListBucket`,
`DeleteObject`, and abort of multipart uploads). Do not reuse `R2_*` or
`S3_*` credentials.

On Cloudflare R2, turn on a bucket lock or a retention rule that blocks
deletes for a period you choose. Then a stolen application token cannot erase
every backup at once. Retention in the app may warn that old copies could not
be removed; the new backup is still kept. Add a lifecycle rule that expires
incomplete multipart uploads after a day or two.

| Variable | Required | Notes |
|---|---|---|
| `BACKUP_S3_ENDPOINT` | yes, to turn backups on | S3-compatible endpoint, such as `https://<account>.r2.cloudflarestorage.com` |
| `BACKUP_S3_BUCKET` | yes | Private bucket name. Must differ from `R2_BUCKET` and `S3_BUCKET` |
| `BACKUP_S3_ACCESS_KEY_ID` | yes | Token for the backup bucket only |
| `BACKUP_S3_SECRET_ACCESS_KEY` | yes | Secret for that token |
| `BACKUP_S3_REGION` | no | Default `auto` |
| `BACKUP_S3_PREFIX` | no | Folder inside the bucket. Default `sastra`. Letters, numbers, dots, dashes, underscores, and single slashes. Each installation needs its own bucket or its own prefix |

Give each installation its own bucket, or at least its own `BACKUP_S3_PREFIX`.
Retention deletes older objects that match this installation’s name pattern
under that prefix. Two installations that share a bucket and a prefix can
delete each other’s old backups.

Set `BACKUP_S3_*` on the app service only, then restart the app. Migration
and scheduler containers do not need these variables. The first time
storage is configured and no backup has succeeded, the next hourly check
starts a backup immediately. Set the variables only when you want that.

The published image includes `pg_dump` 18 (`PG_CLIENT_VERSION`, default 18).
Rebuild the image after pulling this feature so the client is installed. A
client older than the database server fails with a message on the settings
page instead of writing a bad file.

## Schedule

On **Settings → Backups**, a super admin chooses:

- **How often:** Off, Every day, Every week, or Every month. The default is every month.
- **Copies to keep:** a whole number from 1 to 365. The default is 12.

**Save backup settings** stores that choice. **Back up now** runs immediately.
It ignores the schedule and the 6-hour wait after a failed scheduled backup.
It still needs backup storage, and it does nothing if a backup is already running.

The existing minute cron tick (`POST /api/cron/tick`) checks about once an
hour whether a backup is due. You do not add another scheduled task. The check
returns as soon as it decides. The copy continues in the app process, so a
scheduler with a short HTTP timeout is not held open for the whole dump.

A scheduled backup is due when backups are not off, storage is configured, and
the last success is older than the interval. Every day means 24 hours. Every
week means 7 days. Every month means one calendar month in UTC. If none has
succeeded yet, the first one is due immediately. After a failed scheduled
backup, the next scheduled try waits at least 6 hours.

Only one backup runs at a time. A second attempt reports that a backup is
already running. The lock is a session advisory lock, so the backup needs a
direct, session-capable connection. Set `DATABASE_MIGRATION_URL` to the
database host when `DATABASE_URL` goes through a transaction-mode pooler
(including Neon’s pooled host). After the lock is taken, the app checks that
this session still holds it and that a second connection cannot take it.
That check is best-effort: a pooler can still look like a direct session.
Operators behind a pooler must set `DATABASE_MIGRATION_URL` to the direct
host. If the check does not see the lock, backups refuse to run and the
settings page shows why. They do not run unlocked.

`pg_dump` uses the TLS mode from that database URL. `sslmode=verify-full`
with no CA file uses the system trust store (`sslrootcert=system`).
`sslmode=verify-ca` needs a CA file (`NODE_EXTRA_CA_CERTS`, or `sslrootcert`
set to a file path). The app does not change one mode into the other.
`sslrootcert=system` is only valid with `verify-full`.

A backup counts as successful when `pg_dump` exits successfully, the upload
finishes, and storage confirms the file is nonempty. Verification and history
have time to finish after the upload. The object name looks like
`sastra/<database-name>-20261205T070809Z.dump`. A second attempt in the same
second uses the next free second instead of replacing an existing object.
After the new object is verified and that success is recorded, older objects
with the same name pattern are deleted until only the retained copies remain.
Nothing else in the bucket is deleted. If listing or deleting those older
copies fails, the new backup still counts as saved and the page shows a
warning. When verification is inconclusive, the run fails and the uploaded
file stays in the bucket. If saving the success fails, the app tries again
and keeps the file. A run closed later in history lists the key to check.
If cleanup cannot confirm removal after a failed upload, the error gives the
key and any known multipart upload ID. Check that key and upload in the bucket.

The page shows whether storage is ready, the last success (time and size), the
last failure (time and a short error), the next due time, and about 10 recent
runs. It shows the file name only, not the storage endpoint. Times use the
super admin’s timezone.

## Managed databases

The bundled `pg_dump` is major version 18. That matches the Compose database
(PostgreSQL 18 with pgvector) and the recommended Neon major version.

If the database server is a newer major version than the bundled client, the
backup fails with a clear message and nothing is stored. Build an image with
a matching client:

```bash
docker build --build-arg PG_CLIENT_VERSION=18 -t sastra .
```

Use the server’s major version in place of 18. The client must be the same
major or newer. It must not be older.

## Restore

Practice on a copy. Restoring replaces the data in the target database.

1. Stop the app so nothing writes during the restore.
2. Create an empty PostgreSQL database on the same major version as the backup
   or newer. The database must be able to create the `vector` extension.
   pgvector data does not restore onto a server without that extension.
3. Download the `.dump` object from the backup bucket.
4. Create the extension, then restore with `pg_restore`. Use a client that is
   the same major version as the dump or newer.

```bash
psql "$RESTORE_URL" -c "CREATE EXTENSION IF NOT EXISTS vector;"
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$RESTORE_URL" ./backup.dump
```

`$RESTORE_URL` is a direct connection string for the empty database. Role and
privilege commands are omitted because the dump was taken with `--no-owner`
and `--no-privileges`.

Before you start the app again, point both `DATABASE_URL` and
`DATABASE_MIGRATION_URL` at the restored database. Restarting against the old
URLs would open the previous database and, if backups are on, could write a
new copy of that old database. If the app is newer than the backup, its
migrations add the missing tables. They do not undo data that was deleted
after the backup.

An operator may also keep a separate database backup from the database host.
Test one restore before you rely on a copy.
