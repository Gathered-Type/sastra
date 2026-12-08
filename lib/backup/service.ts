import "server-only";

import { Readable } from "node:stream";

import { and, desc, eq, isNull, notLike, or } from "drizzle-orm";
import { uuidv7 } from "uuidv7";

import { db } from "@/lib/db";
import { databaseBackupRuns, databaseBackupSettings } from "@/lib/db/schema";

import { tryBackupLock, type BackupLock } from "./lock";
import {
  ALREADY_RUNNING_MESSAGE,
  BACKUP_TIMEOUT_MS,
  DEFAULT_BACKUP_RETENTION,
  LOCK_LOST_MESSAGE,
  STALE_RUN_MESSAGE,
  backupAttemptStillInProcess,
  backupStorageFromEnv,
  clampRetention,
  databaseNameFromUrl,
  libpqEnvironment,
  parseBackupFrequency,
  sanitizeBackupError,
  scheduledBackupDecision,
  storageNotConfiguredMessage,
  type BackupFrequency,
  type BackupPageData,
  type BackupStorageConfig,
} from "./logic";
import { runBackup, type BackupAttempt, type BackupTrigger } from "./run";
import { spawnPgDump } from "./spawn";
import {
  backupS3Client,
  deleteBackupObject,
  headBackupObject,
  listBackupKeys,
  startBackupUpload,
} from "./storage";

let scheduledInFlight: { startedAt: number; promise: Promise<void> } | null = null;

function connectionString(): string {
  return process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL || "";
}

function secretValues(storage: BackupStorageConfig, url: string): string[] {
  const secrets: string[] = [];
  if (storage.configured) {
    secrets.push(storage.accessKeyId, storage.secretAccessKey);
  }
  if (url) secrets.push(url);
  try {
    const parsed = new URL(url);
    if (parsed.password) secrets.push(decodeURIComponent(parsed.password));
    if (parsed.username) secrets.push(decodeURIComponent(parsed.username));
  } catch {
    // A bad URL is reported later as a failed backup, without the raw value.
  }
  return secrets.filter((secret) => secret.length >= 3);
}

function databaseName(url: string): string {
  try {
    return databaseNameFromUrl(url);
  } catch {
    return "database";
  }
}

function fileName(objectKey: string | null): string | null {
  if (!objectKey) return null;
  const name = objectKey.split("/").pop();
  return name || null;
}

async function readScheduleInputs(storageConfigured: boolean) {
  const [settings] = await db
    .select({
      frequency: databaseBackupSettings.frequency,
      retention: databaseBackupSettings.retention,
    })
    .from(databaseBackupSettings)
    .where(eq(databaseBackupSettings.id, "default"))
    .limit(1);
  const [lastSuccess] = await db
    .select({ finishedAt: databaseBackupRuns.finishedAt, startedAt: databaseBackupRuns.startedAt })
    .from(databaseBackupRuns)
    .where(eq(databaseBackupRuns.status, "succeeded"))
    .orderBy(desc(databaseBackupRuns.finishedAt))
    .limit(1);
  const [lastScheduledFailure] = await db
    .select({ finishedAt: databaseBackupRuns.finishedAt, startedAt: databaseBackupRuns.startedAt })
    .from(databaseBackupRuns)
    .where(and(
      eq(databaseBackupRuns.status, "failed"),
      eq(databaseBackupRuns.trigger, "schedule"),
      or(isNull(databaseBackupRuns.error), notLike(databaseBackupRuns.error, `${STALE_RUN_MESSAGE}%`)),
    ))
    .orderBy(desc(databaseBackupRuns.finishedAt))
    .limit(1);
  const frequency = parseBackupFrequency(settings?.frequency ?? "monthly") ?? "monthly";
  const retention = clampRetention(settings?.retention ?? DEFAULT_BACKUP_RETENTION);
  const decision = scheduledBackupDecision({
    now: new Date(),
    frequency,
    storageConfigured,
    lastSuccessAt: lastSuccess?.finishedAt ?? lastSuccess?.startedAt ?? null,
    lastScheduledFailureAt: lastScheduledFailure?.finishedAt ?? lastScheduledFailure?.startedAt ?? null,
  });
  return { frequency, retention, decision };
}

function createDeps(_trigger: BackupTrigger, startedBy: string | null) {
  const storage = backupStorageFromEnv(process.env);
  const url = connectionString();
  const secrets = secretValues(storage, url);
  let lock: BackupLock | null = null;
  const s3 = storage.configured ? backupS3Client(storage) : null;

  return {
    now: () => new Date(),
    timeoutMs: BACKUP_TIMEOUT_MS,
    storage,
    databaseName: databaseName(url),
    secrets,
    markStaleRunning: async (timeoutMs: number) => {
      if (!lock) throw new Error(LOCK_LOST_MESSAGE);
      await lock.markStale(timeoutMs);
    },
    scheduledDecision: async () => {
      const { decision } = await readScheduleInputs(storage.configured);
      return { due: decision.due, note: decision.note };
    },
    onStarted: undefined as (() => void) | undefined,
    tryLock: async () => {
      lock = await tryBackupLock(url);
      return lock !== null;
    },
    unlock: async () => {
      const current = lock;
      lock = null;
      await current?.release();
    },
    assertLockHeld: async () => {
      if (!lock) throw new Error(LOCK_LOST_MESSAGE);
      await lock.assertHeld();
    },
    bindLockLoss: (onLost: (message: string) => void) => {
      lock?.bindLoss(onLost);
    },
    serverVersionNum: async () => {
      if (!lock) throw new Error("The database connection is not set.");
      return lock.serverVersionNum();
    },
    pgDumpVersion: async () => {
      const dump = spawnPgDump("pg_dump", ["--version"], libpqEnvironment(url, process.env));
      const chunks: Buffer[] = [];
      try {
        for await (const chunk of dump.stdout) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
      } catch {
        // A missing executable destroys stdout. The exit result carries the error.
      }
      try {
        for await (const chunk of dump.stderr) void chunk;
      } catch {
        // stderr is closed with the missing executable.
      }
      const result = await dump.exited;
      if (result.error) throw result.error;
      if (result.code !== 0) throw new Error("Could not read the pg_dump version.");
      return Buffer.concat(chunks).toString("utf8");
    },
    startDump: () => spawnPgDump(
      "pg_dump",
      ["--format=custom", "--no-owner", "--no-privileges", "--no-password"],
      libpqEnvironment(url, process.env),
    ),
    startUpload: (key: string, body: Readable, requestSignal: AbortSignal, runId: string) => {
      if (!storage.configured || !s3) throw new Error("Backup storage is not set up.");
      return startBackupUpload({
        client: s3,
        bucket: storage.bucket,
        key,
        body,
        runId,
        signal: requestSignal,
      });
    },
    headObject: async (key: string, requestSignal: AbortSignal) => {
      if (!storage.configured || !s3) return null;
      return headBackupObject(s3, storage.bucket, key, requestSignal);
    },
    deleteObject: async (key: string, requestSignal: AbortSignal) => {
      if (!storage.configured || !s3) return;
      await deleteBackupObject(s3, storage.bucket, key, requestSignal);
    },
    listKeys: async (prefix: string, requestSignal: AbortSignal) => {
      if (!storage.configured || !s3) return [];
      return listBackupKeys(s3, storage.bucket, prefix, requestSignal);
    },
    retentionCount: async () => (await readScheduleInputs(storage.configured)).retention,
    recordStart: async (input: { trigger: BackupTrigger; key: string | null }) => {
      const id = uuidv7();
      await db.insert(databaseBackupRuns).values({
        id,
        trigger: input.trigger,
        status: "running",
        startedAt: new Date(),
        objectKey: input.key,
        startedBy: input.trigger === "manual" ? startedBy : null,
      });
      return id;
    },
    recordFinish: async (input: {
      id: string;
      status: "succeeded" | "failed";
      sizeBytes?: number;
      error?: string;
      warning?: string;
    }) => {
      const updated = await db
        .update(databaseBackupRuns)
        .set({
          status: input.status,
          finishedAt: new Date(),
          sizeBytes: input.sizeBytes ?? null,
          error: input.error ?? null,
          warning: input.warning ?? null,
        })
        .where(and(
          eq(databaseBackupRuns.id, input.id),
          eq(databaseBackupRuns.status, input.warning ? "succeeded" : "running"),
        ))
        .returning({ id: databaseBackupRuns.id });
      if (!updated.length && input.status === "succeeded" && !input.warning) {
        // A previous write may have committed before its caller timed out.
        const [existing] = await db.select({ status: databaseBackupRuns.status })
          .from(databaseBackupRuns)
          .where(eq(databaseBackupRuns.id, input.id));
        if (existing?.status !== "succeeded") throw new Error("The backup status could not be saved.");
      }
    },
  };
}

/**
 * A settings-page read may close crashed rows only when it holds the backup
 * lock. If the lock is busy, a backup is still running and must be left alone.
 */
async function reapStaleBackupRunsIfIdle(): Promise<void> {
  const url = connectionString();
  if (!url) return;
  let lock: BackupLock | null = null;
  try {
    lock = await tryBackupLock(url);
    if (!lock) return;
    await lock.markStale(BACKUP_TIMEOUT_MS);
  } catch {
    // The page still loads when the lock cannot be checked.
  } finally {
    await lock?.release();
  }
}

/** Read the settings page. A missing settings row uses the defaults. */
export async function loadBackupPageData(): Promise<BackupPageData> {
  const storage = backupStorageFromEnv(process.env);
  await reapStaleBackupRunsIfIdle();
  const { frequency, retention, decision } = await readScheduleInputs(storage.configured);
  const history = await db
    .select()
    .from(databaseBackupRuns)
    .orderBy(desc(databaseBackupRuns.startedAt))
    .limit(10);
  const [lastSuccess] = await db
    .select({
      finishedAt: databaseBackupRuns.finishedAt,
      startedAt: databaseBackupRuns.startedAt,
      sizeBytes: databaseBackupRuns.sizeBytes,
    })
    .from(databaseBackupRuns)
    .where(eq(databaseBackupRuns.status, "succeeded"))
    .orderBy(desc(databaseBackupRuns.finishedAt))
    .limit(1);
  const [lastFailure] = await db
    .select({
      finishedAt: databaseBackupRuns.finishedAt,
      startedAt: databaseBackupRuns.startedAt,
      error: databaseBackupRuns.error,
    })
    .from(databaseBackupRuns)
    .where(eq(databaseBackupRuns.status, "failed"))
    .orderBy(desc(databaseBackupRuns.finishedAt))
    .limit(1);
  const running = history.some((run) => run.status === "running") || Boolean(
    (await db
      .select({ id: databaseBackupRuns.id })
      .from(databaseBackupRuns)
      .where(eq(databaseBackupRuns.status, "running"))
      .limit(1))[0],
  );
  const successAt = lastSuccess?.finishedAt ?? lastSuccess?.startedAt ?? null;
  const failureAt = lastFailure?.finishedAt ?? lastFailure?.startedAt ?? null;
  return {
    storageConfigured: storage.configured,
    storageMessage: storage.configured ? null : storageNotConfiguredMessage(storage),
    missingVariables: storage.configured ? [] : storage.missing,
    frequency,
    retention,
    running,
    lastSuccess: successAt ? { at: successAt.toISOString(), sizeBytes: lastSuccess?.sizeBytes ?? null } : null,
    lastFailure: failureAt
      ? { at: failureAt.toISOString(), error: lastFailure?.error || "The backup failed." }
      : null,
    nextDueAt: decision.nextDueAt ? decision.nextDueAt.toISOString() : null,
    scheduleNote: decision.note,
    history: history.map((run) => ({
      id: run.id,
      trigger: run.trigger,
      status: run.status,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      sizeBytes: run.sizeBytes,
      error: run.error,
      warning: run.warning,
      fileName: fileName(run.objectKey),
    })),
  };
}

export async function saveBackupSettings(input: {
  userId: string;
  frequency: BackupFrequency;
  retention: number;
}): Promise<void> {
  const now = new Date();
  await db
    .insert(databaseBackupSettings)
    .values({
      id: "default",
      frequency: input.frequency,
      retention: input.retention,
      updatedAt: now,
      updatedBy: input.userId,
    })
    .onConflictDoUpdate({
      target: databaseBackupSettings.id,
      set: {
        frequency: input.frequency,
        retention: input.retention,
        updatedAt: now,
        updatedBy: input.userId,
      },
    });
}

export async function startManualBackup(userId: string): Promise<BackupAttempt> {
  return runBackup(createDeps("manual", userId), "manual");
}

/**
 * Cheap hourly check for the cron tick. The dump itself keeps running in this
 * process after the tick responds. The Compose scheduler gives each tick five
 * minutes, which is shorter than a database copy. A failure is stored on the
 * backup run, not as a failed tick.
 */
export async function runScheduledBackupCheck(): Promise<{
  ok: true;
  note: string;
  result: Record<string, unknown>;
}> {
  try {
    const storage = backupStorageFromEnv(process.env);
    if (!storage.configured) {
      const note = storageNotConfiguredMessage(storage);
      return { ok: true, note, result: { skipped: "not-configured" } };
    }
    const { decision } = await readScheduleInputs(true);
    if (!decision.due) {
      return { ok: true, note: decision.note, result: { skipped: "not-due" } };
    }
    if (
      scheduledInFlight
      && backupAttemptStillInProcess(scheduledInFlight.startedAt, Date.now(), BACKUP_TIMEOUT_MS)
    ) {
      return { ok: true, note: ALREADY_RUNNING_MESSAGE, result: { skipped: "already-running" } };
    }
    let resolveStarted: () => void = () => undefined;
    const startedGate = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const deps = createDeps("schedule", null);
    deps.onStarted = () => resolveStarted();
    const attemptPromise = runBackup(deps, "schedule");
    const flight = {
      startedAt: Date.now(),
      promise: attemptPromise.then(() => undefined, () => undefined).finally(() => {
        if (scheduledInFlight === flight) scheduledInFlight = null;
      }),
    };
    scheduledInFlight = flight;
    const raced = await Promise.race([
      attemptPromise.then((attempt) => ({ kind: "done" as const, attempt })),
      startedGate.then(() => ({ kind: "started" as const })),
    ]);
    if (raced.kind === "started" || (raced.kind === "done" && raced.attempt.outcome === "succeeded")) {
      return {
        ok: true,
        note: raced.kind === "done" ? raced.attempt.note : "Backup started.",
        result: { started: true },
      };
    }
    return { ok: true, note: raced.attempt.note, result: raced.attempt.result };
  } catch (error) {
    return {
      ok: true,
      note: sanitizeBackupError(
        error instanceof Error && error.message ? error.message : "Could not check whether a backup is due.",
      ),
      result: { skipped: "check-failed" },
    };
  }
}
