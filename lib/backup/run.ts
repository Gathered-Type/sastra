/**
 * One backup attempt. pg_dump, S3, and the database are injected so tests can
 * fake them. Success requires a clean dump, completed upload, and a non-empty
 * object. A completed upload is kept unless storage confirms it is empty.
 */
import { PassThrough, Readable } from "node:stream";

import {
  ALREADY_RUNNING_MESSAGE,
  BACKUP_TIMEOUT_MS,
  CLIENT_MISSING_MESSAGE,
  EMPTY_BACKUP_MESSAGE,
  HISTORY_UNRECORDED_MESSAGE,
  LOCK_LOST_KEPT_MESSAGE,
  LOCK_LOST_MESSAGE,
  PARTS_REMAIN_MESSAGE,
  SHUTDOWN_MESSAGE,
  TIMEOUT_MESSAGE,
  UPLOAD_UNVERIFIED_MESSAGE,
  isBackupTlsError,
  objectNotOursNote,
  partialRemainsNote,
  partialUnconfirmedNote,
  backupObjectKey,
  clampRetention,
  comparePgVersions,
  keysToPrune,
  parsePgDumpVersion,
  sanitizeBackupError,
  storageNotConfiguredMessage,
  type BackupStorageConfig,
} from "./logic";
import { setBackupAbort } from "./shutdown";

export type BackupTrigger = "manual" | "schedule";

export type DumpExit = {
  code: number | null;
  error: NodeJS.ErrnoException | null;
};

export type DumpProcess = {
  stdout: Readable;
  stderr: Readable;
  /** Always settles. A missing executable is `error`, not an unhandled rejection. */
  exited: Promise<DumpExit>;
  kill: () => void;
};

export type UploadHandle = {
  done: Promise<void>;
  /** Acknowledges cancellation. Underlying storage requests may still be running. */
  abort: () => Promise<void>;
  /** Resolves when every storage request this upload started has settled. */
  settled: Promise<void>;
  uploadId?: () => string | null;
  /** Set when AbortMultipartUpload was rejected for a reason other than a missing upload. */
  abortFailure?: () => string | null;
  /** A write reached storage but its durable result could not be confirmed. */
  cleanupUnconfirmed?: () => boolean;
  /** The storage response may have been lost after a complete object was committed. */
  objectMayBeComplete?: () => boolean;
};

export type BackupObjectInfo = {
  size: number | null;
  runId: string | null;
};

export type StopReason = "timeout" | "shutdown" | "lock";

export type BackupDeps = {
  now: () => Date;
  timeoutMs: number;
  storage: BackupStorageConfig;
  databaseName: string;
  secrets: string[];
  markStaleRunning: (timeoutMs: number) => Promise<void>;
  scheduledDecision: () => Promise<{ due: boolean; note: string }>;
  tryLock: () => Promise<boolean>;
  unlock: () => Promise<void>;
  /** Throws when this run no longer holds the advisory lock. */
  assertLockHeld: () => Promise<void>;
  /** Called when the lock session dies or ownership cannot be confirmed. */
  bindLockLoss: (onLost: (message: string) => void) => void;
  /** Called after the lock is held and the running row exists. Not called for a refused run. */
  onStarted?: () => void;
  serverVersionNum: () => Promise<number>;
  pgDumpVersion: () => Promise<string>;
  startDump: () => DumpProcess;
  startUpload: (key: string, body: Readable, signal: AbortSignal, runId: string) => UploadHandle;
  /** Null when the key does not exist. Zero is an empty object that does exist. */
  headObject: (key: string, signal: AbortSignal) => Promise<BackupObjectInfo | null>;
  deleteObject: (key: string, signal: AbortSignal) => Promise<void>;
  listKeys: (prefix: string, signal: AbortSignal) => Promise<string[]>;
  retentionCount: () => Promise<number>;
  recordStart: (input: { trigger: BackupTrigger; key: string | null }) => Promise<string>;
  recordFinish: (input: {
    id: string;
    status: "succeeded" | "failed";
    sizeBytes?: number;
    error?: string;
    warning?: string;
  }) => Promise<void>;
};

export type BackupAttempt = {
  ok: boolean;
  outcome: "succeeded" | "failed" | "skipped" | "already-running";
  note: string;
  result: Record<string, unknown>;
};

async function readTail(stream: Readable, max = 4000): Promise<string> {
  let text = "";
  try {
    for await (const chunk of stream) {
      text += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
      if (text.length > max) text = text.slice(-max);
    }
  } catch {
    // The stream is destroyed when a timed-out dump is killed.
  }
  return text.trim();
}

/** Finalization has a fresh budget, with bounded individual operations. */
const FINALIZATION_LIMIT_MS = 5 * 60_000;
const PHASE_LIMIT_MS = 60_000;
/** Cleanup waits for in-flight storage, then stops, so a stalled request cannot hold the run open. */
const CLEANUP_LIMIT_MS = 30_000;

function failure(note: string, extra: Record<string, unknown> = {}): BackupAttempt {
  return { ok: false, outcome: "failed", note, result: { error: note, ...extra } };
}

function raceMs<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  if (ms <= 0) {
    void promise.catch(() => undefined);
    return Promise.reject(new Error(message));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function storageWithin<T>(work: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
  if (ms <= 0) throw new Error(TIMEOUT_MESSAGE);
  const controller = new AbortController();
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  signal.throwIfAborted();
  try {
    return await raceMs(work(signal), ms, TIMEOUT_MESSAGE);
  } finally {
    controller.abort();
  }
}

async function recordFailure(
  deps: BackupDeps,
  id: string,
  message: string,
): Promise<BackupAttempt> {
  await raceMs(deps.recordFinish({ id, status: "failed", error: message }), PHASE_LIMIT_MS, TIMEOUT_MESSAGE);
  return failure(message);
}

/**
 * Run one backup. Scheduled calls do nothing when storage is off, the
 * frequency is off, or the interval has not elapsed. Manual calls ignore that
 * wait and still require storage. A second call while one holds the lock
 * reports that a backup is already running and writes nothing.
 */
export async function runBackup(deps: BackupDeps, trigger: BackupTrigger): Promise<BackupAttempt> {
  let held = false;
  try {
    if (!deps.storage.configured) {
      const note = storageNotConfiguredMessage(deps.storage);
      if (trigger === "schedule") {
        return { ok: true, outcome: "skipped", note, result: { skipped: "not-configured" } };
      }
      return failure(note);
    }
    if (trigger === "schedule") {
      const decision = await deps.scheduledDecision();
      if (!decision.due) {
        return { ok: true, outcome: "skipped", note: decision.note, result: { skipped: "not-due" } };
      }
    }
    held = await deps.tryLock();
    if (!held) {
      return {
        ok: true,
        outcome: "already-running",
        note: ALREADY_RUNNING_MESSAGE,
        result: { skipped: "already-running" },
      };
    }
    return await performBackup(deps, trigger);
  } catch (error) {
    const note = sanitizeBackupError(
      error instanceof Error && error.message ? error.message : "The backup did not finish.",
      deps.secrets,
    ) || "The backup did not finish. Try again.";
    try {
      const id = await raceMs(
        deps.recordStart({ trigger, key: null }),
        CLEANUP_LIMIT_MS,
        TIMEOUT_MESSAGE,
      );
      await raceMs(
        deps.recordFinish({ id, status: "failed", error: note }),
        CLEANUP_LIMIT_MS,
        TIMEOUT_MESSAGE,
      );
    } catch {
      // The caller still receives the failure when the history row cannot be saved.
    }
    return failure(note);
  } finally {
    if (held) {
      await raceMs(deps.unlock(), CLEANUP_LIMIT_MS, TIMEOUT_MESSAGE).catch(() => undefined);
    }
  }
}

async function writeChunk(body: PassThrough, chunk: Buffer): Promise<void> {
  if (body.destroyed) {
    throw new Error("The upload stream closed before pg_dump finished.");
  }
  if (body.write(chunk)) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      body.off("drain", onDrain);
      body.off("error", onError);
      body.off("close", onClose);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("The upload stream closed before pg_dump finished."));
    };
    body.once("drain", onDrain);
    body.once("error", onError);
    body.once("close", onClose);
  });
}

/**
 * Bytes from pg_dump go into a stream this run owns. That stream ends only
 * after exit code 0. A killed or failed dump destroys it with an error, so a
 * closed stdout cannot complete a short object under the backup name.
 */
async function bridgeDump(dump: DumpProcess, body: PassThrough): Promise<{ exit: DumpExit; stderr: string }> {
  const stderr = readTail(dump.stderr);
  let streamError: unknown;
  try {
    for await (const chunk of dump.stdout) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      await writeChunk(body, buf);
    }
  } catch (error) {
    streamError = error;
  }
  const exit = await dump.exited;
  const errText = await stderr;
  if (exit.error) {
    if (!body.destroyed) body.destroy(exit.error);
  } else if (exit.code === 0 && !streamError) {
    body.end();
  } else if (!body.destroyed) {
    const reason = streamError instanceof Error
      ? streamError
      : new Error(`pg_dump stopped (${exit.code ?? "stopped"})`);
    body.destroy(reason);
  }
  return { exit, stderr: errText };
}

async function reserveKey(
  deps: BackupDeps,
  signal: AbortSignal,
  prefix: string,
  databaseName: string,
  within: <T>(promise: Promise<T>) => Promise<T>,
): Promise<string> {
  let at = deps.now();
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const key = backupObjectKey(prefix, databaseName, at);
    const existing = await within(deps.headObject(key, signal));
    if (existing === null) return key;
    at = new Date(at.getTime() + 1000);
  }
  throw new Error("Could not find a free backup name. Try again in a minute.");
}

async function performBackup(deps: BackupDeps, trigger: BackupTrigger): Promise<BackupAttempt> {
  const storage = deps.storage;
  if (!storage.configured) return failure("Backup storage is not set up.");

  const timeoutMs = deps.timeoutMs || BACKUP_TIMEOUT_MS;
  const deadlineAt = Date.now() + timeoutMs;
  const remaining = () => deadlineAt - Date.now();
  const within = <T>(promise: Promise<T>) => raceMs(promise, remaining(), TIMEOUT_MESSAGE);
  const startRow = (key: string | null) => raceMs(
    deps.recordStart({ trigger, key }), Math.min(remaining(), PHASE_LIMIT_MS), TIMEOUT_MESSAGE,
  );
  // Cleanup still runs after the deadline. It waits for storage requests to
  // settle, then stops at its own limit so a late response cannot hold the lock open.
  const withinCleanup = <T>(promise: Promise<T>) => raceMs(promise, CLEANUP_LIMIT_MS, TIMEOUT_MESSAGE);
  const abortController = new AbortController();
  const signal = abortController.signal;
  let stopReason: StopReason | null = null;
  let lockFailure: string | null = null;
  let dump: DumpProcess | null = null;
  let upload: UploadHandle | null = null;
  let uploadCompleted = false;
  let verificationFailure: string | null = null;
  let confirmedEmpty = false;
  let verified = false;

  const failFast = (reason: StopReason) => {
    if (!stopReason) stopReason = reason;
    abortController.abort();
    if (!uploadCompleted) {
      dump?.kill();
      void upload?.abort().catch(() => undefined);
    }
  };
  const timer = setTimeout(() => failFast("timeout"), timeoutMs);
  setBackupAbort(() => failFast("shutdown"));
  deps.bindLockLoss((message) => {
    lockFailure = message;
    failFast("lock");
  });

  const stopMessage = () => {
    if (stopReason === "timeout") return TIMEOUT_MESSAGE;
    if (stopReason === "shutdown") return SHUTDOWN_MESSAGE;
    if (stopReason === "lock") return verified ? LOCK_LOST_KEPT_MESSAGE : (lockFailure || LOCK_LOST_MESSAGE);
    return null;
  };

  try {
    await within(deps.markStaleRunning(timeoutMs));
    let versionText = "";
    try {
      versionText = await within(deps.pgDumpVersion());
    } catch (error) {
      const message = stopMessage()
        ?? (isBackupTlsError(error) && error instanceof Error ? error.message : CLIENT_MISSING_MESSAGE);
      const id = await startRow(null);
      return recordFailure(deps, id, message);
    }
    const versions = comparePgVersions(
      parsePgDumpVersion(versionText),
      await within(deps.serverVersionNum()),
    );
    if (!versions.ok) {
      const id = await startRow(null);
      return recordFailure(deps, id, versions.message);
    }

    const key = await reserveKey(deps, signal, storage.prefix, deps.databaseName, within);
    const id = await startRow(key);
    try {
      deps.onStarted?.();
    } catch {
      // Announcing the start must not fail a backup that already has a row.
    }

    try {
      dump = deps.startDump();
      if (stopReason) {
        dump.kill();
        throw new Error(stopMessage() ?? LOCK_LOST_MESSAGE);
      }
      const body = new PassThrough();
      upload = deps.startUpload(key, body, signal, id);
      const streamed = bridgeDump(dump, body);
      const uploaded = upload.done.then(
        () => "ok" as const,
        (error: unknown) => error,
      );
      const stream = await within(streamed);
      const uploadResult = await within(uploaded);
      if (uploadResult === "ok" && stream.exit.code === 0 && !stream.exit.error) {
        uploadCompleted = true;
        clearTimeout(timer);
      }
      const stopped = stopMessage();
      if (stopped) throw new Error(stopped);
      if (stream.exit.error) {
        throw new Error(CLIENT_MISSING_MESSAGE);
      }
      if (stream.exit.code !== 0) {
        const detail = sanitizeBackupError(stream.stderr, deps.secrets);
        throw new Error(detail
          ? `Could not back up. ${detail}`
          : `Could not back up. pg_dump stopped (${stream.exit.code ?? "stopped"}). Try again.`);
      }
      if (uploadResult !== "ok") {
        throw new Error("Could not back up. The saved copy did not finish uploading. Try again.");
      }

      const finalizeBy = Date.now() + FINALIZATION_LIMIT_MS;
      const phaseMs = () => Math.min(finalizeBy - Date.now(), PHASE_LIMIT_MS);
      const phase = <T>(work: () => Promise<T>): Promise<T> => {
        const ms = phaseMs();
        if (signal.aborted) return Promise.reject(new Error(stopMessage() ?? LOCK_LOST_MESSAGE));
        if (ms <= 0) return Promise.reject(new Error(TIMEOUT_MESSAGE));
        return raceMs(work(), ms, TIMEOUT_MESSAGE);
      };
      const request = <T>(work: (signal: AbortSignal) => Promise<T>) => storageWithin(work, phaseMs(), signal);

      const stored = await request((requestSignal) => deps.headObject(key, requestSignal)).catch(() => null);
      if (!stored || stored.size === null || stored.size < 0) {
        verificationFailure = `${UPLOAD_UNVERIFIED_MESSAGE} Key: ${key}.`;
        throw new Error(verificationFailure);
      }
      if (stored.runId !== id) {
        verificationFailure = objectNotOursNote(key);
        throw new Error(verificationFailure);
      }
      if (stored.size === 0) {
        confirmedEmpty = true;
        throw new Error(EMPTY_BACKUP_MESSAGE);
      }
      const size = stored.size;
      verified = true;

      await phase(deps.assertLockHeld);
      const saveSuccess = () => deps.recordFinish({ id, status: "succeeded", sizeBytes: size });
      try {
        await phase(saveSuccess).catch(() => phase(saveSuccess));
      } catch {
        // A timed-out write can still commit. Leave a running row for stale-run
        // cleanup rather than racing the success update with a failed status.
        return failure(`${HISTORY_UNRECORDED_MESSAGE} Key: ${key}.`);
      }

      let warning: string | undefined;
      try {
        await phase(deps.assertLockHeld);
        const retention = clampRetention(await phase(deps.retentionCount));
        const listed = await request((requestSignal) => deps.listKeys(`${storage.prefix}/`, requestSignal));
        for (const old of keysToPrune(listed, {
          prefix: storage.prefix,
          databaseName: deps.databaseName,
          retention,
          keepKey: key,
        })) {
          await request((requestSignal) => deps.deleteObject(old, requestSignal));
        }
      } catch {
        warning = "The backup was saved, but old copies could not be removed.";
        await withinCleanup(deps.recordFinish({ id, status: "succeeded", sizeBytes: size, warning })).catch(() => undefined);
      }
      const note = warning ? `Backup saved. ${warning}` : "Backup saved.";
      return {
        ok: true,
        outcome: "succeeded",
        note,
        result: { sizeBytes: size, key, warning: warning ?? null },
      };
    } catch (error) {
      if (!uploadCompleted) dump?.kill();
      const settled = uploadCompleted || await settleUpload(upload);
      let note = sanitizeBackupError(
        stopMessage()
          ?? (error instanceof Error && error.message
            ? error.message
            : "The backup did not finish. Try again."),
        deps.secrets,
      );
      if (verified) {
        if (stopReason === "lock") note = LOCK_LOST_KEPT_MESSAGE;
      } else if (upload && (!uploadCompleted || confirmedEmpty)) {
        const mayBeComplete = upload.objectMayBeComplete?.() ?? false;
        const leftover = await removeOwnedObject(deps, key, id, settled && (!mayBeComplete || confirmedEmpty), confirmedEmpty);
        const notes = [leftover];
        if (!settled || (!uploadCompleted && mayBeComplete) || upload.cleanupUnconfirmed?.()) {
          notes.push(partialUnconfirmedNote(key));
        }
        if (upload.abortFailure?.()) notes.push(`${PARTS_REMAIN_MESSAGE} Key: ${key}.`);
        const cleanupNote = [...new Set(notes.filter(Boolean))].join(" ");
        if (cleanupNote) {
          const uploadId = upload.uploadId?.();
          note = `${note} ${cleanupNote}${uploadId ? ` Upload id: ${uploadId}.` : ""}`;
        }
      } else if (uploadCompleted) {
        note = verificationFailure ?? `${UPLOAD_UNVERIFIED_MESSAGE} Key: ${key}.`;
      }
      await withinCleanup(deps.recordFinish({ id, status: "failed", error: note })).catch(() => undefined);
      return failure(note);
    }
  } finally {
    clearTimeout(timer);
    setBackupAbort(null);
  }
}

async function settleUpload(upload: UploadHandle | null): Promise<boolean> {
  if (!upload) return true;
  // abort() can resolve before a storage request that was already sent.
  // settled is that request. Cleanup must not head the key before it finishes.
  return raceMs(
    Promise.all([upload.abort(), upload.settled, upload.done.catch(() => undefined)]),
    CLEANUP_LIMIT_MS,
    TIMEOUT_MESSAGE,
  ).then(() => true, () => false);
}

/**
 * Delete the key only when its metadata is this run's id.
 * A missing object, a different run id, or a metadata read error is not a claim.
 * After that, look once more so a request that landed during cleanup is visible.
 */
async function removeOwnedObject(
  deps: BackupDeps,
  key: string,
  runId: string,
  canDelete: boolean,
  emptyOnly: boolean,
): Promise<string | null> {
  const notes: string[] = [];
  const cleanupBy = Date.now() + CLEANUP_LIMIT_MS;
  const request = <T>(work: (signal: AbortSignal) => Promise<T>) => storageWithin(work, cleanupBy - Date.now());
  const look = async (): Promise<"missing" | "ours" | "keep" | "other" | "unreadable"> => {
    try {
      const info = await request((signal) => deps.headObject(key, signal));
      if (!info) return "missing";
      if (info.runId !== runId) return "other";
      return canDelete && (!emptyOnly || info.size === 0) ? "ours" : "keep";
    } catch {
      return "unreadable";
    }
  };

  const first = await look();
  if (first === "ours") {
    try {
      await request((signal) => deps.deleteObject(key, signal));
    } catch {
      notes.push(partialUnconfirmedNote(key));
    }
  } else if (first === "other") {
    notes.push(objectNotOursNote(key));
  } else if (first === "unreadable") {
    notes.push(partialUnconfirmedNote(key));
  }

  const second = await look();
  if (second === "ours" || second === "keep") notes.push(partialRemainsNote(key));
  else if (second === "other") notes.push(objectNotOursNote(key));
  else if (second === "unreadable") notes.push(partialUnconfirmedNote(key));

  return [...new Set(notes)].join(" ") || null;
}
