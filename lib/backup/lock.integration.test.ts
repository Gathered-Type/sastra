/**
 * The lock predicate against a real PostgreSQL. Skipped unless
 * BACKUP_LOCK_TEST_URL points at a disposable database. The SQL must match
 * this exact advisory lock: another advisory lock on the same backend does
 * not count, and a query error is not reported as "not held".
 */
import { once } from "node:events";
import { createConnection, createServer, type AddressInfo, type Socket } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";
import { describe, expect, it } from "vitest";

import {
  BACKUP_LOCK_NAME,
  backupLockIsGranted,
  confirmBackupLock,
  markStaleBackupRuns,
  tryBackupLock,
} from "./lock";
import { isCrashReapedBackupError, LOCK_LOST_MESSAGE, OWNERSHIP_UNCONFIRMED_MESSAGE } from "./logic";

const url = process.env.BACKUP_LOCK_TEST_URL;

describe.skipIf(!url)("backup lock against PostgreSQL", () => {
  const databaseUrl = url ?? "";

  async function withSql<T>(run: (sql: ReturnType<typeof postgres>) => Promise<T>): Promise<T> {
    const sql = postgres(databaseUrl, { max: 1, prepare: false, idle_timeout: 0, connect_timeout: 10 });
    try {
      return await run(sql);
    } finally {
      await sql.end({ timeout: 5 }).catch(() => undefined);
    }
  }

  it("does not treat an unrelated advisory lock as the backup lock", async () => {
    await withSql(async (sql) => {
      await sql`select pg_advisory_lock(42::bigint)`;
      expect(await backupLockIsGranted(sql)).toBe(false);
      const again = await sql<{ locked: boolean }[]>`
        select pg_try_advisory_lock(42::bigint) as locked
      `;
      expect(again[0]?.locked).toBe(true);
      expect(await backupLockIsGranted(sql)).toBe(false);
      await sql`select pg_advisory_unlock(42::bigint)`;
    });
  });

  it("sees the exact lock, including a second take on the same backend", async () => {
    await withSql(async (sql) => {
      const first = await sql<{ locked: boolean }[]>`
        select pg_try_advisory_lock(hashtext(${BACKUP_LOCK_NAME})::bigint) as locked
      `;
      const second = await sql<{ locked: boolean }[]>`
        select pg_try_advisory_lock(hashtext(${BACKUP_LOCK_NAME})::bigint) as locked
      `;
      expect(first[0]?.locked).toBe(true);
      expect(second[0]?.locked).toBe(true);
      expect(await backupLockIsGranted(sql)).toBe(true);
      const other = postgres(databaseUrl, { max: 1, prepare: false, connect_timeout: 10 });
      try {
        const taken = await other<{ locked: boolean }[]>`
          select pg_try_advisory_lock(hashtext(${BACKUP_LOCK_NAME})::bigint) as locked
        `;
        expect(taken[0]?.locked).toBe(false);
      } finally {
        await other.end({ timeout: 5 }).catch(() => undefined);
      }
      // Same-session takes stack. One unlock leaves the second take granted.
      await sql`select pg_advisory_unlock(hashtext(${BACKUP_LOCK_NAME})::bigint)`;
      expect(await backupLockIsGranted(sql)).toBe(true);
      await sql`select pg_advisory_unlock(hashtext(${BACKUP_LOCK_NAME})::bigint)`;
      expect(await backupLockIsGranted(sql)).toBe(false);
    });
  });

  it("reports a query error as ownership unconfirmed", async () => {
    await withSql(async (sql) => {
      await sql`begin`;
      await sql`select 1 / 0`.catch(() => undefined);
      await expect(confirmBackupLock(sql)).rejects.toThrow(OWNERSHIP_UNCONFIRMED_MESSAGE);
      try {
        await confirmBackupLock(sql);
        throw new Error("expected the lock check to fail");
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).not.toBe(LOCK_LOST_MESSAGE);
      }
      await sql`rollback`;
    });
  });

  it("closes a stale row only on the session that holds the backup lock", async () => {
    await withSql(async (sql) => {
      await sql`
        create table if not exists database_backup_runs (
          id uuid primary key,
          trigger text not null,
          status text not null,
          started_at timestamp default now() not null,
          finished_at timestamp,
          size_bytes bigint,
          object_key text,
          error text,
          warning text,
          started_by text
        )
      `;
    });

    const staleId = "00000000-0000-7000-8000-0000000000a1";
    const freshId = "00000000-0000-7000-8000-0000000000a2";
    const unlockedId = "00000000-0000-7000-8000-0000000000a3";
    const staleKey = "sastra/workspace-20261205T070809Z.dump";
    await withSql(async (sql) => {
      await sql`delete from database_backup_runs where id in (${staleId}::uuid, ${freshId}::uuid, ${unlockedId}::uuid)`;
      await sql`
        insert into database_backup_runs (id, trigger, status, started_at, object_key)
        values
          (${staleId}::uuid, 'schedule', 'running', now() - interval '2 hours', ${staleKey}),
          (${freshId}::uuid, 'schedule', 'running', now(), null)
      `;
    });

    const lock = await tryBackupLock(databaseUrl);
    expect(lock).not.toBeNull();
    try {
      await lock!.markStale(60_000);
    } finally {
      await lock!.release();
    }

    await withSql(async (sql) => {
      const rows = await sql<{ id: string; status: string; error: string | null }[]>`
        select id::text as id, status, error from database_backup_runs
        where id in (${staleId}::uuid, ${freshId}::uuid, ${unlockedId}::uuid)
      `;
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(staleId)?.status).toBe("failed");
      expect(byId.get(staleId)?.error).toContain("A backup file may exist");
      expect(byId.get(staleId)?.error).toContain(staleKey);
      expect(isCrashReapedBackupError(byId.get(staleId)?.error)).toBe(true);
      expect(byId.get(freshId)?.status).toBe("running");

      await sql`
        insert into database_backup_runs (id, trigger, status, started_at)
        values (${unlockedId}::uuid, 'schedule', 'running', now() - interval '2 hours')
      `;
      await sql`select pg_advisory_lock(99::bigint)`;
      await markStaleBackupRuns(sql, 60_000);
      const after = await sql<{ status: string }[]>`
        select status from database_backup_runs where id = ${unlockedId}::uuid
      `;
      expect(after[0]?.status).toBe("running");
      await sql`select pg_advisory_unlock(99::bigint)`;
      await sql`delete from database_backup_runs where id in (${staleId}::uuid, ${freshId}::uuid, ${unlockedId}::uuid)`;
    });
  });

  it("reports lock loss when the lock socket closes", async () => {
    const lock = await tryBackupLock(databaseUrl);
    if (!lock) throw new Error("Test session could not acquire the lock");
    const alarm = new AbortController();
    try {
      const lost = new Promise<string>((resolve) => lock.bindLoss(resolve));
      await withSql(async (sql) => {
        const rows = await sql<{ pid: number }[]>`
          select pid from pg_locks
          where locktype = 'advisory'
            and database = (select oid from pg_database where datname = current_database())
            and granted
            and pid <> pg_backend_pid()
            and classid = ((hashtext(${BACKUP_LOCK_NAME})::bigint >> 32) & 4294967295)::oid
            and objid = (hashtext(${BACKUP_LOCK_NAME})::bigint & 4294967295)::oid
            and objsubid = 1
        `;
        expect(rows[0]?.pid).toBeGreaterThan(0);
        await sql`select pg_terminate_backend(${rows[0]!.pid})`;
      });
      expect(await Promise.race([
        lost,
        delay(3_000, "lock socket close was not reported", { signal: alarm.signal }),
      ])).toBe(LOCK_LOST_MESSAGE);
    } finally {
      alarm.abort();
      await lock.release();
    }
  });

  it("ends the dedicated session even when a lock query stalls during teardown", async () => {
    const direct = new URL(databaseUrl);
    let stalled = false;
    const queryReceived = Promise.withResolvers<void>();
    const sockets = new Set<Socket>();
    const proxy = createServer((client) => {
      const pg = createConnection(Number(direct.port || 5432), direct.hostname);
      sockets.add(client);
      sockets.add(pg);
      client.on("data", (chunk) => {
        if (stalled) queryReceived.resolve();
        else pg.write(chunk);
      });
      pg.on("data", (chunk) => { if (!stalled) client.write(chunk); });
      client.on("error", () => pg.destroy());
      pg.on("error", () => client.destroy());
      client.on("close", () => pg.destroy());
      pg.on("close", () => client.destroy());
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const proxied = new URL(direct);
    proxied.hostname = "127.0.0.1";
    proxied.port = String((proxy.address() as AddressInfo).port);
    const alarm = new AbortController();
    let released: Promise<void> | undefined;
    try {
      const lock = await tryBackupLock(proxied.toString());
      if (!lock) throw new Error("Test session could not acquire the lock");
      stalled = true;
      const pendingQuery = lock.assertHeld().catch(() => undefined);
      await queryReceived.promise;
      released = lock.release();
      expect(await Promise.race([
        released.then(() => "released"),
        delay(7_000, "stalled", { signal: alarm.signal }),
      ])).toBe("released");
      await pendingQuery;
      // The relay and database need a turn to observe the disconnect.
      await expect.poll(async () => {
        const next = await tryBackupLock(databaseUrl);
        await next?.release();
        return next !== null;
      }).toBe(true);
    } finally {
      alarm.abort();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
      // On a failed assertion, the sockets are closed even if release is stuck.
      void released?.catch(() => undefined);
    }
  }, 12_000);
});
