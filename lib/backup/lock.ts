/**
 * One dedicated Postgres session for the backup advisory lock.
 * Advisory locks are not safe behind a transaction-mode pooler. This session
 * must be a direct connection. DATABASE_MIGRATION_URL is preferred by the caller.
 * A host-name guess is only a hint. After the lock is taken, two reads must
 * see this exact lock on this backend, and a second connection must fail to
 * take it. That check is best-effort.
 */
import postgres from "postgres";

import { looksLikePooler } from "@/lib/db/config";

import {
  LOCK_LOST_MESSAGE,
  OWNERSHIP_UNCONFIRMED_MESSAGE,
  POOLER_LOCK_MESSAGE,
  STALE_RUN_MESSAGE,
  sessionCanKeepBackupLock,
} from "./logic";

export const BACKUP_LOCK_NAME = "sastra-database-backup";

type Sql = ReturnType<typeof postgres>;

export type BackupLock = {
  assertHeld: () => Promise<void>;
  bindLoss: (onLost: (message: string) => void) => void;
  release: () => Promise<void>;
  serverVersionNum: () => Promise<number>;
  /** Close crashed running rows on this lock session, and only while it holds the lock. */
  markStale: (timeoutMs: number) => Promise<void>;
};

/**
 * True only when this backend holds the backup advisory lock.
 * classid/objid/objsubid are the single-bigint form of hashtext(name).
 * Any other advisory lock on this backend does not match.
 * A query error is thrown. Callers must not turn that into "not held".
 */
export async function backupLockIsGranted(sql: Sql): Promise<boolean> {
  const rows = await sql<{ granted: boolean }[]>`
    select exists (
      select 1 from pg_locks
      where locktype = 'advisory'
        and database = (select oid from pg_database where datname = current_database())
        and pid = pg_backend_pid()
        and granted
        and classid = ((hashtext(${BACKUP_LOCK_NAME})::bigint >> 32) & 4294967295)::oid
        and objid = (hashtext(${BACKUP_LOCK_NAME})::bigint & 4294967295)::oid
        and objsubid = 1
    ) as granted
  `;
  return Boolean(rows[0]?.granted);
}

/**
 * Two reads of the exact lock. A miss is "not held". A query error is
 * "ownership could not be confirmed".
 */
export async function confirmBackupLock(sql: Sql): Promise<void> {
  try {
    const firstSeen = await backupLockIsGranted(sql);
    const secondSeen = await backupLockIsGranted(sql);
    if (!firstSeen || !secondSeen) throw new Error(LOCK_LOST_MESSAGE);
  } catch (error) {
    if (error instanceof Error && error.message === LOCK_LOST_MESSAGE) throw error;
    throw new Error(OWNERSHIP_UNCONFIRMED_MESSAGE);
  }
}

/**
 * Mark timed-out running rows failed, but only if this same session still
 * holds the backup lock. A connection that lost the lock updates nothing.
 */
export async function markStaleBackupRuns(sql: Sql, timeoutMs: number): Promise<void> {
  const ms = Math.max(0, Math.floor(timeoutMs));
  await sql`
    update database_backup_runs
    set status = 'failed',
        finished_at = now(),
        error = ${STALE_RUN_MESSAGE} || case when object_key is null then ''
          else ' A backup file may exist. Check this key in backup storage. Key: ' || object_key || '.' end
    where status = 'running'
      and started_at < now() - (${ms}::int * interval '1 millisecond')
      and exists (
        select 1 from pg_locks
        where locktype = 'advisory'
          and database = (select oid from pg_database where datname = current_database())
          and pid = pg_backend_pid()
          and granted
          and classid = ((hashtext(${BACKUP_LOCK_NAME})::bigint >> 32) & 4294967295)::oid
          and objid = (hashtext(${BACKUP_LOCK_NAME})::bigint & 4294967295)::oid
          and objsubid = 1
      )
  `;
}

function sessionLockMessage(url: string): string {
  if (looksLikePooler(url)) {
    return `${POOLER_LOCK_MESSAGE} The host name looks like a connection pooler.`;
  }
  return POOLER_LOCK_MESSAGE;
}

/**
 * Take the backup lock on one session.
 * Returns null when another session already holds it.
 * Throws when this session cannot prove it holds the lock, or when the check errors.
 */
export async function tryBackupLock(url: string): Promise<BackupLock | null> {
  if (!url) throw new Error("The database connection is not set.");

  let suppressClose = false;
  let lost = false;
  let lostMessage = LOCK_LOST_MESSAGE;
  let onLost: (message: string) => void = () => undefined;
  const markLost = (message: string) => {
    if (lost) return;
    lost = true;
    lostMessage = message;
    onLost(message);
  };

  const sql = postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 0,
    max_lifetime: 0,
    connect_timeout: 30,
    onclose() {
      if (!suppressClose) markLost(LOCK_LOST_MESSAGE);
    },
  });
  let keepalive: ReturnType<typeof setInterval> | null = null;

  const close = async () => {
    if (keepalive) clearInterval(keepalive);
    keepalive = null;
    suppressClose = true;
    await sql.end({ timeout: 5 }).catch(() => undefined);
  };
  // The session probe may have revealed a pooler. Try to unlock explicitly
  // before ending that connection, but let end() bound the wait.
  const unlock = () => sql`select pg_advisory_unlock(hashtext(${BACKUP_LOCK_NAME})::bigint)`.catch(() => undefined);
  try {
    const rows = await sql<{ locked: boolean }[]>`
      select pg_try_advisory_lock(hashtext(${BACKUP_LOCK_NAME})::bigint) as locked
    `;
    if (!rows[0]?.locked) {
      await close();
      return null;
    }

    let firstSeen = false;
    let secondSeen = false;
    try {
      firstSeen = await backupLockIsGranted(sql);
      secondSeen = await backupLockIsGranted(sql);
    } catch {
      void unlock();
      throw new Error(OWNERSHIP_UNCONFIRMED_MESSAGE);
    }

    const probe = postgres(url, {
      max: 1,
      prepare: false,
      idle_timeout: 0,
      connect_timeout: 30,
    });
    let otherAcquired = false;
    try {
      const probeRows = await probe<{ locked: boolean }[]>`
        select pg_try_advisory_lock(hashtext(${BACKUP_LOCK_NAME})::bigint) as locked
      `;
      otherAcquired = Boolean(probeRows[0]?.locked);
      if (otherAcquired) {
        // Try to unlock explicitly if the probe was routed through a pooler.
        void probe`select pg_advisory_unlock(hashtext(${BACKUP_LOCK_NAME})::bigint)`.catch(() => undefined);
      }
    } catch {
      await probe.end({ timeout: 5 }).catch(() => undefined);
      void unlock();
      throw new Error(OWNERSHIP_UNCONFIRMED_MESSAGE);
    }
    await probe.end({ timeout: 5 }).catch(() => undefined);

    if (!sessionCanKeepBackupLock({
      firstSeen,
      secondSeen,
      otherConnectionAcquired: otherAcquired,
    })) {
      void unlock();
      throw new Error(sessionLockMessage(url));
    }

    keepalive = setInterval(() => {
      void backupLockIsGranted(sql).then((ok) => {
        if (!ok) markLost(LOCK_LOST_MESSAGE);
      }).catch(() => markLost(OWNERSHIP_UNCONFIRMED_MESSAGE));
    }, 30_000);
    keepalive.unref();

    return {
      async serverVersionNum() {
        const versionRows = await sql<{ version: string }[]>`
          select current_setting('server_version_num') as version
        `;
        return Number(versionRows[0]?.version);
      },
      bindLoss(handler: (message: string) => void) {
        onLost = handler;
        if (lost) handler(lostMessage);
      },
      async assertHeld() {
        if (lost) throw new Error(lostMessage);
        try {
          await confirmBackupLock(sql);
        } catch (error) {
          const message = error instanceof Error
            && (error.message === LOCK_LOST_MESSAGE || error.message === OWNERSHIP_UNCONFIRMED_MESSAGE)
            ? error.message
            : OWNERSHIP_UNCONFIRMED_MESSAGE;
          markLost(message);
          throw new Error(message);
        }
      },
      async markStale(timeoutMs: number) {
        if (lost) throw new Error(lostMessage);
        await markStaleBackupRuns(sql, timeoutMs);
      },
      // Ending the dedicated session releases its lock, even if I/O stalls.
      release: close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
