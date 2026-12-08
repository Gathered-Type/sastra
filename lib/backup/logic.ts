/**
 * Pure backup rules: schedule, object names, retention, versions, and storage
 * configuration. No database, process, or network calls.
 */

export const DEFAULT_BACKUP_PREFIX = "sastra";
export const BACKUP_TIMEOUT_MS = 60 * 60 * 1000;
export const BACKUP_FAILURE_WAIT_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_BACKUP_RETENTION = 12;

export const BACKUP_S3_REQUIRED = [
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

export const BACKUP_FREQUENCIES = ["off", "daily", "weekly", "monthly"] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export const TIMEOUT_MESSAGE =
  "The backup took too long and was stopped. Try again when the database is quieter.";
export const EMPTY_BACKUP_MESSAGE =
  "The backup file was empty, so it was not kept. Try again.";
export const ALREADY_RUNNING_MESSAGE = "A backup is already running.";
export const CLIENT_MISSING_MESSAGE =
  "Could not back up. pg_dump is not installed on the server. Install a PostgreSQL client that is the same major version as the database or newer.";
/** A crashed "running" row. This is not a finished attempt, so it does not start the 6-hour wait. */
export const STALE_RUN_MESSAGE =
  "This backup was still marked running after the time limit, so it was closed. Any file already stored was left in place.";
export const POOLER_LOCK_MESSAGE =
  "Could not back up. Backups need a direct database connection. Set DATABASE_MIGRATION_URL to the database host, not a connection pooler. A pooled connection cannot hold the backup lock.";
export const LOCK_LOST_MESSAGE =
  "Could not back up. The backup lock was lost before the copy finished. Try again.";
export const LOCK_LOST_KEPT_MESSAGE =
  "The backup file was saved, but the backup lock was lost before it could be recorded. The file was kept.";
export const HISTORY_UNRECORDED_MESSAGE =
  "The backup file was saved, but the app could not confirm its status. The file was kept.";
export const SHUTDOWN_MESSAGE =
  "The backup was stopped because the app is shutting down. Try again after it restarts.";
export const PARTIAL_REMAINS_MESSAGE = "The partial backup file is still in storage.";
export const PARTIAL_UNCONFIRMED_MESSAGE = "The partial backup file could not be confirmed as removed.";
export const OBJECT_NOT_OURS_MESSAGE =
  "An object at this name was left in storage because this backup did not create it.";
export const PARTS_REMAIN_MESSAGE = "Multipart upload parts may still be in storage.";
export const UPLOAD_UNVERIFIED_MESSAGE =
  "The backup file was uploaded, but could not be verified. Check the file in backup storage.";
export const OWNERSHIP_UNCONFIRMED_MESSAGE =
  "Could not back up. Backup lock ownership could not be confirmed. Try again.";
export const VERIFY_CA_NEEDS_CA_MESSAGE =
  "Could not back up. sslmode=verify-ca needs a CA file. Set NODE_EXTRA_CA_CERTS, or set sslrootcert in the database URL to a certificate file. sslrootcert=system is only valid with sslmode=verify-full.";

export function partialRemainsNote(key: string): string {
  return `${PARTIAL_REMAINS_MESSAGE} Key: ${key}.`;
}

export function partialUnconfirmedNote(key: string): string {
  return `${PARTIAL_UNCONFIRMED_MESSAGE} Key: ${key}.`;
}

export function objectNotOursNote(key: string): string {
  return `${OBJECT_NOT_OURS_MESSAGE} Key: ${key}.`;
}

/** True when a failed row was closed by crash recovery, not by a finished dump. */
export function isCrashReapedBackupError(error: string | null | undefined): boolean {
  return error?.startsWith(STALE_RUN_MESSAGE) ?? false;
}

/**
 * The in-process scheduled run blocks a second dump only inside the timeout.
 * After that, the next check asks the advisory lock instead of waiting forever.
 */
export function backupAttemptStillInProcess(startedAt: number, now: number, timeoutMs: number): boolean {
  return now - startedAt < timeoutMs;
}

/**
 * The lock session is usable only when this backend still shows the backup
 * lock on two separate reads and a second connection cannot take it.
 * An unrelated advisory lock does not count.
 */
export function sessionCanKeepBackupLock(input: {
  firstSeen: boolean;
  secondSeen: boolean;
  otherConnectionAcquired: boolean;
}): boolean {
  return input.firstSeen && input.secondSeen && !input.otherConnectionAcquired;
}

/** Thrown before pg_dump starts when verify-ca has no CA file. The mode is left unchanged. */
export class BackupTlsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupTlsError";
  }
}

export function isBackupTlsError(error: unknown): boolean {
  return error instanceof BackupTlsError
    || Boolean(error && typeof error === "object" && "name" in error && error.name === "BackupTlsError");
}

export type ConfiguredBackupStorage = {
  configured: true;
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  prefix: string;
};

export type UnconfiguredBackupStorage = {
  configured: false;
  /** Variable names the admin page must show. Never values. */
  missing: string[];
  reason: "missing" | "same-bucket" | "bad-prefix";
};

export type BackupStorageConfig = ConfiguredBackupStorage | UnconfiguredBackupStorage;

type Env = Record<string, string | undefined>;

function blank(value: string | undefined): boolean {
  return !value || value.trim() === "";
}

/** Strip leading and trailing slashes. An empty value uses the app default. */
export function normalizeBackupPrefix(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return DEFAULT_BACKUP_PREFIX;
  if (!/^[A-Za-z0-9._/-]+$/.test(trimmed) || trimmed.includes("..") || trimmed.includes("//")) {
    return null;
  }
  return trimmed;
}

/**
 * Read backup storage from the environment. Media bucket variables are never
 * used as a fallback. The feature is off unless every required variable is set
 * and the bucket is not the file bucket.
 */
export function backupStorageFromEnv(env: Env): BackupStorageConfig {
  const missing = BACKUP_S3_REQUIRED.filter((name) => blank(env[name]));
  if (missing.length > 0) {
    return { configured: false, missing: [...missing], reason: "missing" };
  }
  const prefix = normalizeBackupPrefix(env.BACKUP_S3_PREFIX);
  if (!prefix) {
    return { configured: false, missing: ["BACKUP_S3_PREFIX"], reason: "bad-prefix" };
  }
  const bucket = env.BACKUP_S3_BUCKET!.trim();
  const mediaBucket = env.R2_BUCKET?.trim() || env.S3_BUCKET?.trim() || "";
  if (mediaBucket && bucket === mediaBucket) {
    return { configured: false, missing: ["BACKUP_S3_BUCKET"], reason: "same-bucket" };
  }
  return {
    configured: true,
    endpoint: env.BACKUP_S3_ENDPOINT!.trim(),
    bucket,
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY!.trim(),
    region: env.BACKUP_S3_REGION?.trim() || "auto",
    prefix,
  };
}

export function storageNotConfiguredMessage(storage: UnconfiguredBackupStorage): string {
  if (storage.reason === "same-bucket") {
    return "Backup storage must be a private bucket that is not the file bucket. Set BACKUP_S3_BUCKET to a different bucket.";
  }
  if (storage.reason === "bad-prefix") {
    return "BACKUP_S3_PREFIX can only use letters, numbers, dots, dashes, underscores, and single slashes.";
  }
  return `Backup storage is not set up. Set ${storage.missing.join(", ")}.`;
}

export function parseBackupFrequency(value: string): BackupFrequency | null {
  return (BACKUP_FREQUENCIES as readonly string[]).includes(value) ? (value as BackupFrequency) : null;
}

/** Retention is only valid as a whole number from 1 to 365. */
export function parseRetention(value: number): number | null {
  if (!Number.isInteger(value) || value < 1 || value > 365) return null;
  return value;
}

/** A bad stored value must not delete every backup. */
export function clampRetention(value: number): number {
  return parseRetention(value) ?? DEFAULT_BACKUP_RETENTION;
}

export function addCalendarMonthsUtc(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth() + months;
  const day = date.getUTCDate();
  const result = new Date(Date.UTC(
    year,
    monthIndex,
    1,
    date.getUTCHours(),
    date.getUTCMinutes(),
    date.getUTCSeconds(),
    date.getUTCMilliseconds(),
  ));
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export function addBackupInterval(date: Date, frequency: Exclude<BackupFrequency, "off">): Date {
  if (frequency === "daily") return new Date(date.getTime() + 24 * 60 * 60 * 1000);
  if (frequency === "weekly") return new Date(date.getTime() + 7 * 24 * 60 * 60 * 1000);
  return addCalendarMonthsUtc(date, 1);
}

export type ScheduleDecision = {
  due: boolean;
  /** When the next scheduled attempt is allowed. Null when backups are off or storage is not set up. */
  nextDueAt: Date | null;
  note: string;
};

/**
 * A scheduled backup is due when storage is configured, frequency is not off,
 * the last success is older than the interval (or there has never been one),
 * and a failed scheduled run has waited at least 6 hours. Manual backups do
 * not use this gate.
 */
export function scheduledBackupDecision(input: {
  now: Date;
  frequency: BackupFrequency;
  storageConfigured: boolean;
  lastSuccessAt: Date | null;
  lastScheduledFailureAt: Date | null;
}): ScheduleDecision {
  if (!input.storageConfigured) {
    return { due: false, nextDueAt: null, note: "Backup storage is not configured." };
  }
  if (input.frequency === "off") {
    return { due: false, nextDueAt: null, note: "Backups are off." };
  }
  const intervalReadyAt = input.lastSuccessAt
    ? addBackupInterval(input.lastSuccessAt, input.frequency)
    : new Date(0);
  const failureReadyAt = input.lastScheduledFailureAt
    ? new Date(input.lastScheduledFailureAt.getTime() + BACKUP_FAILURE_WAIT_MS)
    : null;
  const readyAt = failureReadyAt && failureReadyAt > intervalReadyAt ? failureReadyAt : intervalReadyAt;
  if (input.now.getTime() >= readyAt.getTime()) {
    return { due: true, nextDueAt: input.now, note: "A backup is due." };
  }
  const waitingOnFailure = failureReadyAt !== null && failureReadyAt.getTime() === readyAt.getTime();
  return {
    due: false,
    nextDueAt: readyAt,
    note: waitingOnFailure
      ? "The last scheduled backup failed. The next try waits 6 hours."
      : "The next backup is not due yet.",
  };
}

export function formatBackupTimestamp(date: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${date.getUTCFullYear()}${part(date.getUTCMonth() + 1)}${part(date.getUTCDate())}T${part(date.getUTCHours())}${part(date.getUTCMinutes())}${part(date.getUTCSeconds())}Z`;
}

export function databaseNameFromUrl(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("The database connection is not a valid URL.");
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!name) throw new Error("The database connection is not a valid URL.");
  return name;
}

/** Object keys only use a safe database name. The dump itself uses the real name. */
export function backupFileDatabaseName(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
  return safe || "database";
}

export function backupObjectKey(prefix: string, databaseName: string, at: Date): string {
  return `${prefix}/${backupFileDatabaseName(databaseName)}-${formatBackupTimestamp(at)}.dump`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function backupKeyPattern(prefix: string, databaseName: string): RegExp {
  return new RegExp(
    `^${escapeRegExp(prefix)}/${escapeRegExp(backupFileDatabaseName(databaseName))}-\\d{8}T\\d{6}Z\\.dump$`,
  );
}

/**
 * Oldest matching backup keys beyond `retention`. Keys that do not match this
 * app's backup names are never returned. `keepKey` is reserved first, including
 * when the listing is stale or the new key sorts older than the copies kept.
 */
export function keysToPrune(
  keys: string[],
  options: { prefix: string; databaseName: string; retention: number; keepKey?: string },
): string[] {
  const retention = clampRetention(options.retention);
  const pattern = backupKeyPattern(options.prefix, options.databaseName);
  const matched = keys.filter((key) => pattern.test(key)).sort();
  const keep = new Set<string>();
  if (options.keepKey) keep.add(options.keepKey);
  const occupiesSlot = Boolean(options.keepKey && matched.includes(options.keepKey));
  const slots = Math.max(0, retention - (occupiesSlot ? 1 : 0));
  const others = matched.filter((key) => key !== options.keepKey);
  // slice(-0) is slice(0), which would keep every older copy when no slots remain.
  if (slots > 0) {
    for (const key of others.slice(-slots)) keep.add(key);
  }
  return matched.filter((key) => !keep.has(key));
}

/** Major version from `pg_dump --version`, or null when the text is not recognized. */
export function parsePgDumpVersion(output: string): number | null {
  const match = /PostgreSQL\)\s+(\d+)/.exec(output);
  if (!match) return null;
  const major = Number(match[1]);
  return Number.isInteger(major) ? major : null;
}

export function serverMajorVersion(serverVersionNum: number): number {
  return Math.floor(serverVersionNum / 10000);
}

export function comparePgVersions(
  clientMajor: number | null,
  serverVersionNum: number,
): { ok: true } | { ok: false; message: string } {
  if (clientMajor === null) {
    return { ok: false, message: CLIENT_MISSING_MESSAGE };
  }
  const serverMajor = serverMajorVersion(serverVersionNum);
  if (!Number.isFinite(serverMajor) || serverMajor <= 0) {
    return { ok: false, message: "Could not read the database version. Try again." };
  }
  if (clientMajor < serverMajor) {
    return {
      ok: false,
      message: `Could not back up. pg_dump is version ${clientMajor}, and the database is PostgreSQL ${serverMajor}. Use pg_dump ${serverMajor} or newer.`,
    };
  }
  return { ok: true };
}

const SAFE_LIBPQ_BASE = [
  "PATH",
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SYSTEMROOT",
] as const;

/**
 * Environment for a shell-less pg_dump. The password is only in PGPASSWORD.
 * The connection string itself is not copied into the child environment.
 */
export function libpqEnvironment(
  connectionString: string,
  base: Env = {},
): Record<string, string> {
  const database = databaseNameFromUrl(connectionString);
  const url = new URL(connectionString);
  const env: Record<string, string> = {};
  for (const key of SAFE_LIBPQ_BASE) {
    const value = base[key];
    if (value) env[key] = value;
  }
  env.PGHOST = url.hostname;
  env.PGPORT = url.port || "5432";
  env.PGUSER = decodeURIComponent(url.username);
  env.PGPASSWORD = decodeURIComponent(url.password);
  env.PGDATABASE = database;
  env.PGCONNECT_TIMEOUT = "30";
  const sslmode = url.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  const negotiation = url.searchParams.get("sslnegotiation");
  if (negotiation) env.PGSSLNEGOTIATION = negotiation;
  const sslcert = url.searchParams.get("sslcert");
  if (sslcert) env.PGSSLCERT = sslcert;
  const sslkey = url.searchParams.get("sslkey");
  if (sslkey) env.PGSSLKEY = sslkey;
  // libpq accepts sslrootcert=system only with sslmode=verify-full. verify-ca
  // needs a real CA file. The URL's sslmode is never rewritten.
  const urlRoot = url.searchParams.get("sslrootcert");
  const fileFromUrl = urlRoot && urlRoot !== "system" ? urlRoot : undefined;
  const explicitCa = fileFromUrl || base.NODE_EXTRA_CA_CERTS;
  if (sslmode === "verify-ca" && !explicitCa) {
    throw new BackupTlsError(VERIFY_CA_NEEDS_CA_MESSAGE);
  }
  if (explicitCa) {
    env.PGSSLROOTCERT = explicitCa;
  } else if (sslmode === "verify-full") {
    env.PGSSLROOTCERT = "system";
  }
  return env;
}

/** Remove credentials and connection strings from a short error shown to an admin. */
export function sanitizeBackupError(message: string, secrets: string[] = []): string {
  let text = message.replace(/\s+/g, " ").trim();
  text = text.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
  text = text.replace(/PGPASSWORD=\S+/gi, "PGPASSWORD=[redacted]");
  text = text.replace(/(?:secret|password|access[_-]?key(?:_id)?)\s*[=:]\s*\S+/gi, "[redacted]");
  for (const secret of secrets) {
    if (secret && secret.length >= 3) text = text.split(secret).join("[redacted]");
  }
  return text.slice(0, 300);
}

export function isMissingBinary(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: string }).code === "ENOENT",
  );
}

export type BackupHistoryItem = {
  id: string;
  trigger: "schedule" | "manual";
  status: "running" | "succeeded" | "failed";
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  error: string | null;
  warning: string | null;
  fileName: string | null;
};

export type BackupPageData = {
  storageConfigured: boolean;
  storageMessage: string | null;
  missingVariables: string[];
  frequency: BackupFrequency;
  retention: number;
  running: boolean;
  lastSuccess: { at: string; sizeBytes: number | null } | null;
  lastFailure: { at: string; error: string } | null;
  nextDueAt: string | null;
  scheduleNote: string;
  history: BackupHistoryItem[];
};
