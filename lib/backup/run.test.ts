import { PassThrough, Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

import {
  ALREADY_RUNNING_MESSAGE,
  EMPTY_BACKUP_MESSAGE,
  HISTORY_UNRECORDED_MESSAGE,
  LOCK_LOST_KEPT_MESSAGE,
  LOCK_LOST_MESSAGE,
  PARTIAL_REMAINS_MESSAGE,
  PARTIAL_UNCONFIRMED_MESSAGE,
  POOLER_LOCK_MESSAGE,
  TIMEOUT_MESSAGE,
  UPLOAD_UNVERIFIED_MESSAGE,
} from "./logic";
import { runBackup, type BackupDeps, type DumpExit, type DumpProcess, type UploadHandle } from "./run";

const storage = {
  configured: true as const,
  endpoint: "https://example.r2.cloudflarestorage.com",
  bucket: "backups",
  accessKeyId: "key-id",
  secretAccessKey: "secret-value",
  region: "auto",
  prefix: "sastra",
};

const NEW_KEY = "sastra/sastra-20261205T070809Z.dump";

function dump(options: {
  code?: number | null;
  stdout?: string;
  stderr?: string;
  hang?: boolean;
  error?: NodeJS.ErrnoException | null;
}): DumpProcess & { killed: boolean } {
  let resolveExit: (value: DumpExit) => void = () => undefined;
  const exited = new Promise<DumpExit>((resolve) => {
    resolveExit = resolve;
  });
  const stdout = options.hang
    ? new Readable({ read() {} })
    : Readable.from([Buffer.from(options.stdout ?? "PGDMP")]);
  const stderr = Readable.from([Buffer.from(options.stderr ?? "")]);
  const handle = {
    stdout,
    stderr,
    exited,
    killed: false,
    kill() {
      handle.killed = true;
      stdout.destroy();
      stderr.destroy();
      resolveExit({ code: null, error: null });
    },
  };
  if (!options.hang) {
    queueMicrotask(() => resolveExit({
      code: options.code === undefined ? 0 : options.code,
      error: options.error ?? null,
    }));
  }
  return handle;
}

/**
 * A cleanly ended body completes. A destroyed body does not. This is the
 * upload the dump bridge has to satisfy: closing stdout is not success.
 */
function completingUpload(state: { uploadedKey: string | null; completed: boolean; aborted: boolean }) {
  return (key: string, body: Readable): UploadHandle => {
    state.uploadedKey = key;
    const done = (async () => {
      for await (const chunk of body) void chunk;
      state.completed = true;
    })();
    return {
      done,
      abort: async () => {
        state.aborted = true;
        if (!body.destroyed) body.destroy(new Error("aborted"));
        await done.catch(() => undefined);
      },
      settled: done.then(() => undefined, () => undefined),
    };
  };
}

function deps(overrides: Partial<BackupDeps> = {}): BackupDeps & {
  deleted: string[];
  aborted: boolean;
  completed: boolean;
  uploadedKey: string | null;
  finishes: Array<Record<string, unknown>>;
  order: string[];
} {
  const state = {
    deleted: [] as string[],
    aborted: false,
    completed: false,
    uploadedKey: null as string | null,
    finishes: [] as Array<Record<string, unknown>>,
    order: [] as string[],
  };
  const base: BackupDeps = {
    now: () => new Date("2026-12-05T07:08:09.000Z"),
    timeoutMs: 60_000,
    storage,
    databaseName: "sastra",
    secrets: ["secret-value", "db-password"],
    markStaleRunning: vi.fn(async () => undefined),
    scheduledDecision: vi.fn(async () => ({ due: true, note: "A backup is due." })),
    tryLock: vi.fn(async () => true),
    unlock: vi.fn(async () => undefined),
    assertLockHeld: vi.fn(async () => undefined),
    bindLockLoss: () => undefined,
    serverVersionNum: vi.fn(async () => 180001),
    pgDumpVersion: vi.fn(async () => "pg_dump (PostgreSQL) 18.1"),
    startDump: () => dump({}),
    startUpload: completingUpload(state),
    headObject: vi.fn(async (key: string) => {
      if (state.deleted.includes(key)) return null;
      if (state.completed && key === state.uploadedKey) return { size: 120, runId: "run-1" };
      return null;
    }),
    deleteObject: vi.fn(async (key: string) => {
      state.order.push(`delete:${key}`);
      state.deleted.push(key);
    }),
    listKeys: vi.fn(async () => [
      "sastra/sastra-20260101T000000Z.dump",
      NEW_KEY,
      "uploads/file.bin",
    ]),
    retentionCount: vi.fn(async () => 1),
    recordStart: vi.fn(async () => "run-1"),
    recordFinish: vi.fn(async (input) => {
      state.order.push(`finish:${input.status}`);
      state.finishes.push(input);
    }),
  };
  return Object.assign(state, base, overrides);
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("backup run", () => {
  it("uploads only after pg_dump exits 0, records success, then prunes", async () => {
    const harness = deps();
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("succeeded");
    expect(result.result.key).toBe(NEW_KEY);
    expect(harness.completed).toBe(true);
    expect(harness.deleted).toEqual(["sastra/sastra-20260101T000000Z.dump"]);
    expect(harness.order[0]).toBe("finish:succeeded");
    expect(harness.order[1]).toBe("delete:sastra/sastra-20260101T000000Z.dump");
    expect(harness.finishes[0]).toMatchObject({ status: "succeeded", sizeBytes: 120 });
    expect(harness.unlock).toHaveBeenCalled();
  });

  it("keeps the new object when recording success fails, and does not prune", async () => {
    const harness = deps({
      recordFinish: vi.fn(async (input) => {
        harness.order.push(`finish:${input.status}`);
        harness.finishes.push(input);
        if (input.status === "succeeded") throw new Error("db write failed secret-value");
      }),
    });
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain(HISTORY_UNRECORDED_MESSAGE);
    expect(result.note).toContain(NEW_KEY);
    expect(result.note).not.toContain("secret-value");
    expect(harness.deleted).not.toContain(NEW_KEY);
    expect(harness.listKeys).not.toHaveBeenCalled();
    expect(harness.finishes.map((finish) => finish.status)).toEqual(["succeeded", "succeeded"]);
  });

  it("retries a timed-out success write before pruning and never writes a competing failure", async () => {
    vi.useFakeTimers();
    try {
      const harness = deps({
        recordFinish: vi.fn(async (input) => {
          harness.finishes.push(input);
          if (harness.finishes.length === 1) await delay(65_000);
        }),
      });
      const pending = runBackup(harness, "manual");
      await vi.advanceTimersByTimeAsync(59_000);
      expect(harness.deleted).toEqual([]);
      await vi.advanceTimersByTimeAsync(7_000);
      expect(await pending).toMatchObject({ outcome: "succeeded" });
      expect(harness.finishes.map((finish) => finish.status)).toEqual(["succeeded", "succeeded"]);
      expect(harness.deleted).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a verified object when the lock is lost before the status is saved", async () => {
    const harness = deps();
    harness.bindLockLoss = (onLost) => {
      harness.assertLockHeld = vi.fn(async () => {
        onLost(LOCK_LOST_MESSAGE);
        throw new Error("lost");
      });
    };
    const result = await runBackup(harness, "manual");
    expect(result.note).toBe(LOCK_LOST_KEPT_MESSAGE);
    expect(harness.deleted).not.toContain(NEW_KEY);
    expect(harness.completed).toBe(true);
  });

  it("does not complete the upload when pg_dump closes stdout without exiting 0", async () => {
    const harness = deps({ startDump: () => dump({ code: null, stdout: "PARTIAL" }) });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(harness.completed).toBe(false);
    expect(harness.aborted).toBe(true);
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it("stops a dump killed mid-stream and does not keep a partial object", async () => {
    const harness = deps({
      startDump: () => {
        const stdout = new PassThrough();
        const stderr = Readable.from([]);
        let resolveExit: (value: DumpExit) => void = () => undefined;
        const exited = new Promise<DumpExit>((resolve) => {
          resolveExit = resolve;
        });
        const handle: DumpProcess = {
          stdout,
          stderr,
          exited,
          kill() {
            stdout.destroy(new Error("killed"));
            resolveExit({ code: null, error: null });
          },
        };
        queueMicrotask(() => {
          stdout.write(Buffer.from("PARTIAL"));
          handle.kill();
        });
        return handle;
      },
    });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(harness.completed).toBe(false);
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it("aborts and deletes when completion is rejected after a clean body", async () => {
    const harness = deps({
      startUpload: (key, body) => {
        harness.uploadedKey = key;
        const done = (async () => {
          for await (const chunk of body) void chunk;
          throw new Error("CompleteMultipartUpload rejected");
        })();
        return {
          done,
          abort: async () => {
            harness.aborted = true;
            if (!body.destroyed) body.destroy();
            await done.catch(() => undefined);
          },
          settled: done.then(() => undefined, () => undefined),
          uploadId: () => "mpu-9",
          abortFailure: () => "AbortMultipartUpload rejected",
        };
      },
      headObject: vi.fn(async (key: string) => {
        if (harness.deleted.includes(key)) return null;
        if (key === harness.uploadedKey) return { size: 20, runId: "run-1" };
        return null;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain("uploading");
    expect(result.note).toContain("mpu-9");
    expect(result.note).toContain(NEW_KEY);
    expect(harness.aborted).toBe(true);
    expect(harness.completed).toBe(false);
    expect(harness.deleted).toContain(NEW_KEY);
  });

  it("finishes a multi-minute dump and slow upload with a fresh budget for verification", async () => {
    vi.useFakeTimers();
    try {
      const harness = deps({
        timeoutMs: 211_000,
        startDump: () => {
          const stdout = Readable.from((async function* () {
            await delay(135_000);
            yield Buffer.from("PGDMP");
          })());
          return {
            stdout,
            stderr: Readable.from([]),
            exited: delay(135_000).then(() => ({ code: 0, error: null })),
            kill: () => stdout.destroy(),
          };
        },
        startUpload: (key, body) => {
          harness.uploadedKey = key;
          const done = (async () => {
            for await (const chunk of body) void chunk;
            await delay(75_000);
            harness.completed = true;
          })();
          return { done, abort: async () => { harness.aborted = true; }, settled: done };
        },
        headObject: async (key) => {
          if (key !== harness.uploadedKey) return null;
          await delay(2_000);
          return { size: 120, runId: "run-1" };
        },
      });
      const pending = runBackup(harness, "manual");
      await vi.advanceTimersByTimeAsync(211_000);
      expect(harness.completed).toBe(true);
      expect(harness.finishes).toEqual([]);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await pending).toMatchObject({ outcome: "succeeded" });
      expect(harness.aborted).toBe(false);
      expect(harness.finishes.map((finish) => finish.status)).toEqual(["succeeded"]);
      expect(harness.deleted).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for a storage request that finishes after abort is acknowledged", async () => {
    let landedAt = 0;
    let visible = false;
    const harness = deps({
      timeoutMs: 40,
      startUpload: (key, body) => {
        harness.uploadedKey = key;
        let acknowledge: () => void = () => undefined;
        const acknowledged = new Promise<void>((resolve) => {
          acknowledge = resolve;
        });
        const settled = acknowledged.then(() => new Promise<void>((resolve) => {
          setTimeout(() => {
            visible = true;
            landedAt = Date.now();
            resolve();
          }, 200);
        }));
        let rejectDone: (error: Error) => void = () => undefined;
        const done = new Promise<void>((_, reject) => {
          rejectDone = reject;
        });
        void (async () => {
          try {
            for await (const chunk of body) void chunk;
          } catch {
            // The abort destroys the body. The late PUT is `settled`, not `done`.
          }
        })();
        return {
          done,
          abort: async () => {
            harness.aborted = true;
            body.on("error", () => undefined);
            if (!body.destroyed) body.destroy(new Error("aborted"));
            acknowledge();
            rejectDone(new Error("aborted"));
          },
          settled,
        };
      },
      headObject: vi.fn(async (key: string) => {
        if (key !== harness.uploadedKey) return null;
        if (harness.deleted.includes(key)) return null;
        if (visible) return { size: 80, runId: "run-1" };
        return null;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.note).toContain(TIMEOUT_MESSAGE);
    expect(landedAt).toBeGreaterThan(0);
    expect(harness.deleted).toContain(NEW_KEY);
    expect(harness.aborted).toBe(true);
  });

  it("keeps a completed upload when verification stalls and records its key", async () => {
    vi.useFakeTimers();
    try {
      let verificationSignal: AbortSignal | undefined;
      const harness = deps({
        headObject: vi.fn<BackupDeps["headObject"]>(async (key, signal) => {
          if (key !== harness.uploadedKey) return null;
          if (verificationSignal) return { size: 120, runId: "run-1" };
          verificationSignal = signal;
          return new Promise<never>(() => undefined);
        }),
      });
      const pending = runBackup(harness, "manual");
      await vi.advanceTimersByTimeAsync(61_000);
      const result = await pending;
      expect(result.note).toContain(UPLOAD_UNVERIFIED_MESSAGE);
      expect(result.note).toContain(NEW_KEY);
      expect(verificationSignal?.aborted).toBe(true);
      expect(harness.finishes).toMatchObject([{ status: "failed", error: result.note }]);
      expect(harness.deleted).toEqual([]);
      expect(harness.listKeys).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("records the key and upload id when settlement misses the cleanup deadline", async () => {
    vi.useFakeTimers();
    try {
      let visible = false;
      const harness = deps({
        timeoutMs: 100,
        startUpload: (_key, body) => {
          body.resume();
          const settled = delay(35_000).then(() => { visible = true; });
          return {
            done: settled.then(() => { throw new Error("Upload cancelled"); }),
            abort: async () => undefined,
            settled,
            uploadId: () => "late-multipart-id",
          };
        },
        headObject: async () => visible ? { size: 80, runId: "run-1" } : null,
      });
      const pending = runBackup(harness, "manual");
      await vi.advanceTimersByTimeAsync(31_000);
      const result = await pending;
      expect(result.note).toContain(PARTIAL_UNCONFIRMED_MESSAGE);
      expect(result.note).toContain(NEW_KEY);
      expect(result.note).toContain("late-multipart-id");
      expect(harness.finishes).toMatchObject([{ status: "failed", error: result.note }]);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(visible).toBe(true);
      expect(harness.deleted).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves a file that may have completed before the upload response was lost", async () => {
    const harness = deps({
      startUpload: (key, body) => {
        harness.uploadedKey = key;
        const done = (async () => {
          for await (const chunk of body) void chunk;
          throw new Error("Response lost after the write");
        })();
        return {
          done,
          abort: async () => undefined,
          settled: done.catch(() => undefined),
          objectMayBeComplete: () => true,
          cleanupUnconfirmed: () => true,
          uploadId: () => "unconfirmed-multipart-id",
        };
      },
      headObject: async (key) => key === harness.uploadedKey ? { size: 120, runId: "run-1" } : null,
    });
    const result = await runBackup(harness, "manual");
    expect(result.note).toContain(PARTIAL_UNCONFIRMED_MESSAGE);
    expect(result.note).toContain(NEW_KEY);
    expect(result.note).toContain("unconfirmed-multipart-id");
    expect(harness.finishes).toMatchObject([{ status: "failed", error: result.note }]);
    expect(harness.deleted).toEqual([]);
  });

  it("says when a failed upload's object is still in storage", async () => {
    const harness = deps({
      startDump: () => dump({ code: 1, stderr: "dump failed" }),
      headObject: vi.fn(async (key: string) => (
        key === harness.uploadedKey ? { size: 50, runId: "run-1" } : null
      )),
    });
    const result = await runBackup(harness, "manual");
    expect(result.note).toContain(PARTIAL_REMAINS_MESSAGE);
    expect(harness.deleted).toContain(NEW_KEY);
  });

  it("moves to the next second when the backup name is already taken", async () => {
    const harness = deps({
      headObject: vi.fn(async (key: string) => {
        if (harness.deleted.includes(key)) return null;
        if (harness.completed && key === harness.uploadedKey) return { size: 80, runId: "run-1" };
        if (key === NEW_KEY) return { size: 10, runId: "other-run" };
        return null;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("succeeded");
    expect(result.result.key).toBe("sastra/sastra-20261205T070810Z.dump");
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it("records a pg_dump failure, removes the partial object, and hides the password", async () => {
    let reserved = false;
    const harness = deps({
      startDump: () => dump({ code: 1, stderr: "password authentication failed for db-password" }),
      headObject: vi.fn(async (key: string) => {
        if (!reserved) {
          reserved = true;
          return null;
        }
        if (harness.deleted.includes(key)) return null;
        if (key === NEW_KEY) return { size: 40, runId: "run-1" };
        return null;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(result.note).not.toContain("db-password");
    expect(harness.aborted).toBe(true);
    expect(harness.completed).toBe(false);
    expect(harness.deleted).toContain(NEW_KEY);
    expect(harness.finishes[0]).toMatchObject({ status: "failed" });
  });

  it("fails when the uploaded object is empty", async () => {
    const harness = deps({
      headObject: vi.fn(async (key: string) => {
        if (harness.deleted.includes(key)) return null;
        if (harness.completed && key === harness.uploadedKey) return { size: 0, runId: "run-1" };
        return null;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.note).toBe(EMPTY_BACKUP_MESSAGE);
    expect(harness.finishes[0]).toMatchObject({ status: "failed" });
    expect(harness.deleted).toContain(NEW_KEY);
  });

  it("kills the dump and aborts the upload on timeout", async () => {
    const child = dump({ hang: true });
    const harness = deps({ timeoutMs: 20, startDump: () => child });
    const result = await runBackup(harness, "manual");
    expect(result.note).toContain(TIMEOUT_MESSAGE);
    expect(child.killed).toBe(true);
    expect(harness.aborted).toBe(true);
  });

  it("aborts the dump when the lock session is lost during the upload", async () => {
    const child = dump({ hang: true });
    const harness = deps({ timeoutMs: 5_000, startDump: () => child });
    harness.bindLockLoss = (onLost) => {
      setTimeout(onLost, 15);
    };
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain("lock");
    expect(child.killed).toBe(true);
    expect(harness.completed).toBe(false);
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it("records a failed row when the connection cannot hold the lock", async () => {
    const harness = deps({
      tryLock: vi.fn(async () => {
        throw new Error(POOLER_LOCK_MESSAGE);
      }),
    });
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain("DATABASE_MIGRATION_URL");
    expect(harness.recordStart).toHaveBeenCalledWith({ trigger: "schedule", key: null });
    expect(harness.finishes[0]).toMatchObject({ status: "failed" });
    expect(harness.unlock).not.toHaveBeenCalled();
  });

  it("records a failure that happens before a run row exists", async () => {
    const harness = deps({
      headObject: vi.fn(async () => {
        throw new Error("storage down");
      }),
    });
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("failed");
    expect(harness.recordStart).toHaveBeenCalledWith({ trigger: "schedule", key: null });
    expect(harness.finishes[0]).toMatchObject({ status: "failed" });
  });

  it("does nothing when a backup is already running", async () => {
    const harness = deps({ tryLock: vi.fn(async () => false) });
    const result = await runBackup(harness, "manual");
    expect(result).toMatchObject({ ok: true, outcome: "already-running", note: ALREADY_RUNNING_MESSAGE });
    expect(harness.recordStart).not.toHaveBeenCalled();
    expect(harness.unlock).not.toHaveBeenCalled();
  });

  it("skips a scheduled run that is not due and still lets a manual run start", async () => {
    const quiet = deps({ scheduledDecision: vi.fn(async () => ({ due: false, note: "The next backup is not due yet." })) });
    expect((await runBackup(quiet, "schedule")).outcome).toBe("skipped");
    expect(quiet.tryLock).not.toHaveBeenCalled();
    expect(quiet.markStaleRunning).not.toHaveBeenCalled();
    const manual = deps({ scheduledDecision: vi.fn(async () => ({ due: false, note: "not due" })) });
    expect((await runBackup(manual, "manual")).outcome).toBe("succeeded");
  });

  it("does not start a scheduled run when storage is not configured", async () => {
    const harness = deps({
      storage: { configured: false, missing: ["BACKUP_S3_BUCKET"], reason: "missing" },
    });
    const result = await runBackup(harness, "schedule");
    expect(result).toMatchObject({ ok: true, outcome: "skipped" });
    expect(result.note).toContain("BACKUP_S3_BUCKET");
    expect(harness.tryLock).not.toHaveBeenCalled();
  });

  it("records verify-ca without a CA file instead of a missing client", async () => {
    const harness = deps({
      pgDumpVersion: vi.fn(async () => {
        const error = new Error("Could not back up. sslmode=verify-ca needs a CA file.");
        error.name = "BackupTlsError";
        throw error;
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain("CA file");
    expect(result.note).not.toContain("not installed");
    expect(harness.uploadedKey).toBeNull();
  });

  it("records a clear failure when pg_dump is older than the server", async () => {
    const started = vi.fn();
    const harness = deps({
      pgDumpVersion: vi.fn(async () => "pg_dump (PostgreSQL) 16.4"),
      onStarted: started,
    });
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("failed");
    expect(result.note).toContain("PostgreSQL 18");
    expect(harness.uploadedKey).toBeNull();
    expect(started).not.toHaveBeenCalled();
  });

  it("keeps a successful backup when retention cannot delete old copies", async () => {
    const harness = deps({ listKeys: vi.fn(async () => { throw new Error("list denied"); }) });
    const result = await runBackup(harness, "schedule");
    expect(result.outcome).toBe("succeeded");
    expect(result.note).toContain("old copies");
    expect(harness.finishes[0]).toMatchObject({ status: "succeeded" });
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it.each(["list", "delete"])("cancels a stalled retention %s before releasing the lock", async (operation) => {
    vi.useFakeTimers();
    try {
      let cancelled = false;
      const stall = (signal: AbortSignal): Promise<never> => new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          cancelled = true;
          reject(signal.reason);
        }, { once: true });
      });
      const harness = deps(operation === "list"
        ? { listKeys: vi.fn((_prefix, signal) => stall(signal)) }
        : { deleteObject: vi.fn((_key, signal) => stall(signal)) });
      harness.unlock = async () => { harness.order.push(cancelled ? "cancelled" : "still active"); };
      const pending = runBackup(harness, "manual");
      await vi.advanceTimersByTimeAsync(61_000);
      expect(await pending).toMatchObject({ outcome: "succeeded", result: { warning: expect.any(String) } });
      expect(harness.order).toEqual(["finish:succeeded", "finish:succeeded", "cancelled"]);
      if (operation === "list") expect(harness.deleteObject).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces the start only after the running row exists", async () => {
    const order: string[] = [];
    const harness = deps({
      recordStart: vi.fn(async () => {
        order.push("row");
        return "run-1";
      }),
      onStarted: () => order.push("started"),
    });
    expect((await runBackup(harness, "schedule")).outcome).toBe("succeeded");
    expect(order).toEqual(["row", "started"]);
  });

  it("does not start an upload after the lock is already lost", async () => {
    const child = dump({ hang: true });
    let started = false;
    let lose: (message: string) => void = () => undefined;
    const harness = deps({
      startDump: () => {
        lose("The backup lock was lost before the copy finished. Try again.");
        return child;
      },
      startUpload: () => {
        started = true;
        return {
          done: Promise.resolve(),
          abort: async () => undefined,
          settled: Promise.resolve(),
        };
      },
    });
    harness.bindLockLoss = (onLost) => {
      lose = onLost;
    };
    const result = await runBackup(harness, "manual");
    expect(started).toBe(false);
    expect(child.killed).toBe(true);
    expect(result.note).toContain("lock");
    expect(harness.deleted).not.toContain(NEW_KEY);
  });

  it("does not delete another run's object at a key this run only saw as free", async () => {
    const store = new Map<string, { size: number; runId: string }>();
    let releaseStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      releaseStarted = resolve;
    });
    let lose: (message: string) => void = () => undefined;
    const harness = deps({
      recordStart: vi.fn(async () => "run-a"),
      headObject: vi.fn(async (key: string) => store.get(key) ?? null),
      deleteObject: vi.fn(async (key: string) => {
        store.delete(key);
        harness.deleted.push(key);
      }),
      startUpload: (_key, body) => {
        releaseStarted();
        // The real uploader subscribes to body errors. This fake must too:
        // destroying the body otherwise crashes the process.
        body.on("error", () => undefined);
        let rejectDone: (error: Error) => void = () => undefined;
        const done = new Promise<void>((_, reject) => {
          rejectDone = reject;
        });
        return {
          done,
          abort: async () => {
            harness.aborted = true;
            if (!body.destroyed) body.destroy(new Error("aborted"));
            rejectDone(new Error("aborted"));
          },
          settled: Promise.resolve(),
        };
      },
    });
    harness.bindLockLoss = (onLost) => {
      lose = onLost;
    };
    const pending = runBackup(harness, "manual");
    await started;
    store.set(NEW_KEY, { size: 100, runId: "run-b" });
    lose("The backup lock was lost before the copy finished. Try again.");
    const result = await pending;
    expect(store.get(NEW_KEY)?.runId).toBe("run-b");
    expect(harness.deleted).not.toContain(NEW_KEY);
    expect(result.note).toContain(NEW_KEY);
    expect(result.note).toContain("did not create");
  });

  it("leaves the key in place when its metadata cannot be read", async () => {
    let reserved = false;
    const harness = deps({
      startDump: () => dump({ code: 1, stderr: "dump failed" }),
      headObject: vi.fn(async () => {
        if (!reserved) {
          reserved = true;
          return null;
        }
        throw new Error("metadata unreadable");
      }),
    });
    const result = await runBackup(harness, "manual");
    expect(harness.deleted).not.toContain(NEW_KEY);
    expect(result.note).toContain(NEW_KEY);
    expect(result.note).toContain("could not be confirmed");
  });
});
