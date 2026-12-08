import { describe, expect, it } from "vitest";

import {
  BACKUP_FAILURE_WAIT_MS,
  BACKUP_TIMEOUT_MS,
  STALE_RUN_MESSAGE,
  TIMEOUT_MESSAGE,
  addCalendarMonthsUtc,
  backupAttemptStillInProcess,
  backupObjectKey,
  backupStorageFromEnv,
  clampRetention,
  comparePgVersions,
  VERIFY_CA_NEEDS_CA_MESSAGE,
  isCrashReapedBackupError,
  sessionCanKeepBackupLock,
  keysToPrune,
  libpqEnvironment,
  parsePgDumpVersion,
  sanitizeBackupError,
  scheduledBackupDecision,
  storageNotConfiguredMessage,
} from "./logic";

const configured = {
  BACKUP_S3_ENDPOINT: "https://example.r2.cloudflarestorage.com",
  BACKUP_S3_BUCKET: "backups",
  BACKUP_S3_ACCESS_KEY_ID: "key",
  BACKUP_S3_SECRET_ACCESS_KEY: "secret",
};

describe("backup storage configuration", () => {
  it("is off until every required variable is set, and names the missing ones", () => {
    const storage = backupStorageFromEnv({
      ...configured,
      BACKUP_S3_SECRET_ACCESS_KEY: "  ",
      R2_BUCKET: "public-files",
      R2_SECRET_ACCESS_KEY: "media-secret",
    });
    expect(storage.configured).toBe(false);
    if (!storage.configured) {
      expect(storage.missing).toEqual(["BACKUP_S3_SECRET_ACCESS_KEY"]);
      expect(storageNotConfiguredMessage(storage)).toContain("BACKUP_S3_SECRET_ACCESS_KEY");
    }
  });

  it("defaults the region and prefix and never reads the file bucket", () => {
    const storage = backupStorageFromEnv({ ...configured, R2_BUCKET: "public-files" });
    expect(storage).toMatchObject({
      configured: true,
      bucket: "backups",
      region: "auto",
      prefix: "sastra",
    });
  });

  it("stays off when the backup bucket is the file bucket", () => {
    const storage = backupStorageFromEnv({ ...configured, BACKUP_S3_BUCKET: "public-files", R2_BUCKET: "public-files" });
    expect(storage.configured).toBe(false);
    if (!storage.configured) expect(storage.reason).toBe("same-bucket");
  });
});

describe("scheduled backup due times", () => {
  const now = new Date("2026-03-15T12:00:00.000Z");

  it("is due immediately when none has succeeded", () => {
    const decision = scheduledBackupDecision({
      now,
      frequency: "monthly",
      storageConfigured: true,
      lastSuccessAt: null,
      lastScheduledFailureAt: null,
    });
    expect(decision.due).toBe(true);
  });

  it("waits one calendar month, including a short February", () => {
    const success = new Date("2026-01-31T15:45:00.000Z");
    expect(addCalendarMonthsUtc(success, 1).toISOString()).toBe("2026-02-28T15:45:00.000Z");
    expect(addCalendarMonthsUtc(new Date("2024-01-31T00:00:00.000Z"), 1).toISOString()).toBe("2024-02-29T00:00:00.000Z");
    const before = scheduledBackupDecision({
      now: new Date("2026-02-28T15:44:59.000Z"),
      frequency: "monthly",
      storageConfigured: true,
      lastSuccessAt: success,
      lastScheduledFailureAt: null,
    });
    const onTheDot = scheduledBackupDecision({
      now: new Date("2026-02-28T15:45:00.000Z"),
      frequency: "monthly",
      storageConfigured: true,
      lastSuccessAt: success,
      lastScheduledFailureAt: null,
    });
    expect(before.due).toBe(false);
    expect(before.nextDueAt?.toISOString()).toBe("2026-02-28T15:45:00.000Z");
    expect(onTheDot.due).toBe(true);
  });

  it("waits 7 days and 1 day for weekly and daily", () => {
    const success = new Date("2026-03-01T00:00:00.000Z");
    expect(scheduledBackupDecision({
      now: new Date("2026-03-07T23:59:59.000Z"),
      frequency: "weekly",
      storageConfigured: true,
      lastSuccessAt: success,
      lastScheduledFailureAt: null,
    }).due).toBe(false);
    expect(scheduledBackupDecision({
      now: new Date("2026-03-08T00:00:00.000Z"),
      frequency: "weekly",
      storageConfigured: true,
      lastSuccessAt: success,
      lastScheduledFailureAt: null,
    }).due).toBe(true);
    expect(scheduledBackupDecision({
      now: new Date("2026-03-02T00:00:00.000Z"),
      frequency: "daily",
      storageConfigured: true,
      lastSuccessAt: success,
      lastScheduledFailureAt: null,
    }).due).toBe(true);
  });

  it("holds a failed scheduled run for 6 hours without blocking a later manual decision", () => {
    const failure = new Date(now.getTime() - BACKUP_FAILURE_WAIT_MS + 1000);
    const waiting = scheduledBackupDecision({
      now,
      frequency: "daily",
      storageConfigured: true,
      lastSuccessAt: null,
      lastScheduledFailureAt: failure,
    });
    expect(waiting.due).toBe(false);
    expect(waiting.nextDueAt?.getTime()).toBe(failure.getTime() + BACKUP_FAILURE_WAIT_MS);
    const ready = scheduledBackupDecision({
      now,
      frequency: "daily",
      storageConfigured: true,
      lastSuccessAt: null,
      lastScheduledFailureAt: new Date(now.getTime() - BACKUP_FAILURE_WAIT_MS),
    });
    expect(ready.due).toBe(true);
  });

  it("does nothing when storage is missing or the schedule is off", () => {
    expect(scheduledBackupDecision({
      now,
      frequency: "monthly",
      storageConfigured: false,
      lastSuccessAt: null,
      lastScheduledFailureAt: null,
    })).toMatchObject({ due: false, nextDueAt: null });
    expect(scheduledBackupDecision({
      now,
      frequency: "off",
      storageConfigured: true,
      lastSuccessAt: null,
      lastScheduledFailureAt: null,
    })).toMatchObject({ due: false, nextDueAt: null });
  });
});

describe("backup object names and retention", () => {
  it("names the object from the prefix, database, and UTC time", () => {
    expect(backupObjectKey("sastra", "sastra", new Date("2026-12-05T07:08:09.000Z")))
      .toBe("sastra/sastra-20261205T070809Z.dump");
  });

  it("deletes only older keys that match this app's backup names", () => {
    const keys = [
      "sastra/sastra-20260101T000000Z.dump",
      "sastra/sastra-20260301T000000Z.dump",
      "sastra/sastra-20260201T000000Z.dump",
      "sastra/other-20250101T000000Z.dump",
      "sastra/notes.txt",
      "uploads/2026/03/file.bin",
    ];
    expect(keysToPrune(keys, {
      prefix: "sastra",
      databaseName: "sastra",
      retention: 2,
      keepKey: "sastra/sastra-20260301T000000Z.dump",
    })).toEqual(["sastra/sastra-20260101T000000Z.dump"]);
  });

  it("never treats a bad retention as delete-everything", () => {
    expect(clampRetention(0)).toBe(12);
    const keys = ["sastra/sastra-20260101T000000Z.dump"];
    expect(keysToPrune(keys, { prefix: "sastra", databaseName: "sastra", retention: 0 })).toEqual([]);
  });

  it("does not delete a new key that is missing from a stale listing", () => {
    const keepKey = "sastra/sastra-20261205T070809Z.dump";
    const pruned = keysToPrune([
      "sastra/sastra-20260101T000000Z.dump",
      "sastra/sastra-20260201T000000Z.dump",
      "sastra/sastra-20260301T000000Z.dump",
    ], { prefix: "sastra", databaseName: "sastra", retention: 2, keepKey });
    expect(pruned).toEqual(["sastra/sastra-20260101T000000Z.dump"]);
    expect(pruned).not.toContain(keepKey);
  });

  it("does not delete a new key that sorts older than the copies otherwise kept", () => {
    const keepKey = "sastra/sastra-20260101T000000Z.dump";
    const pruned = keysToPrune([
      keepKey,
      "sastra/sastra-20260201T000000Z.dump",
      "sastra/sastra-20260301T000000Z.dump",
    ], { prefix: "sastra", databaseName: "sastra", retention: 1, keepKey });
    expect(pruned).not.toContain(keepKey);
    expect(pruned).toEqual([
      "sastra/sastra-20260201T000000Z.dump",
      "sastra/sastra-20260301T000000Z.dump",
    ]);
  });
});

describe("pg_dump version", () => {
  it("parses the client major version and rejects an older client", () => {
    expect(parsePgDumpVersion("pg_dump (PostgreSQL) 18.1 (Debian 18.1-1.pgdg13+2)")).toBe(18);
    expect(comparePgVersions(18, 180001)).toEqual({ ok: true });
    expect(comparePgVersions(17, 180001).ok).toBe(false);
    expect(comparePgVersions(null, 180001).ok).toBe(false);
  });
});

describe("libpq environment and error text", () => {
  it("puts the password only in PGPASSWORD and keeps the TLS settings", () => {
    const env = libpqEnvironment(
      "postgresql://planner:s3cret%2Fword@db.example:5433/sastra?sslmode=verify-full",
      { PATH: "/usr/bin", NODE_EXTRA_CA_CERTS: "/etc/ssl/certs/coolify-ca.crt", DATABASE_URL: "postgres://planner:s3cret@db/sastra" },
    );
    expect(env.PGPASSWORD).toBe("s3cret/word");
    expect(env.PGHOST).toBe("db.example");
    expect(env.PGPORT).toBe("5433");
    expect(env.PGUSER).toBe("planner");
    expect(env.PGDATABASE).toBe("sastra");
    expect(env.PGSSLMODE).toBe("verify-full");
    expect(env.PGSSLROOTCERT).toBe("/etc/ssl/certs/coolify-ca.crt");
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.BACKUP_S3_SECRET_ACCESS_KEY).toBeUndefined();
    expect(Object.entries(env).filter(([key]) => key !== "PGPASSWORD").some(([, value]) => value.includes("s3cret"))).toBe(false);
  });

  it("points libpq at the system trust store when verify-full has no CA file", () => {
    const env = libpqEnvironment(
      "postgresql://planner:s3cret@db.example/sastra?sslmode=verify-full",
      { PATH: "/usr/bin", DATABASE_URL: "postgres://planner:s3cret@db/sastra", BACKUP_S3_SECRET_ACCESS_KEY: "secret-value" },
    );
    expect(env.PGSSLMODE).toBe("verify-full");
    expect(env.PGSSLROOTCERT).toBe("system");
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.BACKUP_S3_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it("keeps an explicit CA and the other TLS options from the connection URL", () => {
    expect(() => libpqEnvironment("postgresql://planner:s3cret@db.example/sastra?sslmode=verify-ca"))
      .toThrow(VERIFY_CA_NEEDS_CA_MESSAGE);
    expect(() => libpqEnvironment("postgresql://planner:s3cret@db.example/sastra?sslmode=verify-ca&sslrootcert=system"))
      .toThrow(/CA file/);
    const verifyCa = libpqEnvironment(
      "postgresql://planner:s3cret@db.example/sastra?sslmode=verify-ca",
      { NODE_EXTRA_CA_CERTS: "/certs/ca.crt" },
    );
    expect(verifyCa.PGSSLMODE).toBe("verify-ca");
    expect(verifyCa.PGSSLROOTCERT).toBe("/certs/ca.crt");
    const required = libpqEnvironment("postgresql://planner:s3cret@db.example/sastra?sslmode=require");
    expect(required.PGSSLROOTCERT).toBeUndefined();
    const systemOnRequire = libpqEnvironment(
      "postgresql://planner:s3cret@db.example/sastra?sslmode=require&sslrootcert=system",
    );
    expect(systemOnRequire.PGSSLMODE).toBe("require");
    expect(systemOnRequire.PGSSLROOTCERT).toBeUndefined();
    const explicit = libpqEnvironment(
      "postgresql://planner:s3cret@db.example/sastra?sslmode=verify-full&sslrootcert=/certs/root.crt&sslcert=/certs/client.crt&sslkey=/certs/client.key&sslnegotiation=direct",
      { NODE_EXTRA_CA_CERTS: "/etc/ssl/certs/coolify-ca.crt" },
    );
    expect(explicit.PGSSLROOTCERT).toBe("/certs/root.crt");
    expect(explicit.PGSSLCERT).toBe("/certs/client.crt");
    expect(explicit.PGSSLKEY).toBe("/certs/client.key");
    expect(explicit.PGSSLNEGOTIATION).toBe("direct");
    const system = libpqEnvironment("postgresql://planner:s3cret@db.example/sastra?sslmode=verify-full&sslrootcert=system");
    expect(system.PGSSLROOTCERT).toBe("system");
  });

  it("strips connection strings and known secrets from errors", () => {
    const text = sanitizeBackupError(
      "failed postgres://planner:s3cret@db.example/sastra PGPASSWORD=s3cret access key AKIASECRET",
      ["s3cret", "AKIASECRET"],
    );
    expect(text).not.toContain("s3cret");
    expect(text).not.toContain("AKIASECRET");
    expect(text).not.toContain("postgres://");
  });
});

describe("backup lock and crashed runs", () => {
  it("keeps the lock only when both reads see it and another connection did not take it", () => {
    expect(sessionCanKeepBackupLock({
      firstSeen: true,
      secondSeen: true,
      otherConnectionAcquired: false,
    })).toBe(true);
    expect(sessionCanKeepBackupLock({
      firstSeen: true,
      secondSeen: true,
      otherConnectionAcquired: true,
    })).toBe(false);
    expect(sessionCanKeepBackupLock({
      firstSeen: true,
      secondSeen: false,
      otherConnectionAcquired: false,
    })).toBe(false);
    expect(sessionCanKeepBackupLock({
      firstSeen: false,
      secondSeen: true,
      otherConnectionAcquired: false,
    })).toBe(false);
  });

  it("does not treat a crash-closed run as a finished scheduled failure", () => {
    expect(isCrashReapedBackupError(STALE_RUN_MESSAGE)).toBe(true);
    expect(isCrashReapedBackupError(TIMEOUT_MESSAGE)).toBe(false);
    expect(STALE_RUN_MESSAGE).not.toBe(TIMEOUT_MESSAGE);
  });

  it("stops blocking a second scheduled check after the backup timeout", () => {
    const started = 1_000;
    expect(backupAttemptStillInProcess(started, started + 1_000, BACKUP_TIMEOUT_MS)).toBe(true);
    expect(backupAttemptStillInProcess(started, started + BACKUP_TIMEOUT_MS, BACKUP_TIMEOUT_MS)).toBe(false);
  });
});
