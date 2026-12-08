---
title: Database backups
category: "Settings"
roles: [admin, super_admin]
keywords: [backup, backups, database backup, pg_dump, restore, backup storage, retention, back up now]
order: 96
summary: A super admin can save the whole database to a private backup bucket and choose how often to keep copies.
---

# Database backups

Only a **super admin** can open **Settings → Backups**. Workspace admins and
managers do not see this setting. The backup is a copy of the whole database,
not one workspace inside it.

**Back up now** saves a copy immediately. **Save backup settings** stores how
often to back up (Off, Every day, Every week, or Every month) and how many
copies to keep (1 to 365). The default is every month, keeping 12 copies.

Backup storage is set with environment variables, not on this page. Until
`BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, and
`BACKUP_S3_SECRET_ACCESS_KEY` are all set, backups stay off and **Back up now**
is disabled. Use a private bucket that is not the file bucket. Each
installation needs its own bucket or its own `BACKUP_S3_PREFIX`, because
older copies under a shared prefix can be removed when another installation
keeps only its newest files. The bucket should expire unfinished multipart
uploads after a day or two. Backups need a direct database connection
(`DATABASE_MIGRATION_URL` when the app URL is pooled). The settings page
explains when that connection cannot hold the backup lock.

The page shows whether backup storage is ready, the last successful backup,
the last failed backup, the next backup, and recent runs. It does not download
or restore a backup. Restoring is an operator task and needs a PostgreSQL
server with the `vector` extension. See the self-hosting guide for the steps.

If an error gives you a file key, check it in the backup bucket. The file may
already be there even if the app could not verify it or save the result. If the
error also gives you an upload ID, check for an unfinished upload in the bucket.

The button shows **Saving a backup…** until the copy is stored or the error
appears. Saving settings shows **Saving…** until the choice is stored.
