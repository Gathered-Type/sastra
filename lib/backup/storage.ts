/**
 * Backup-bucket S3 calls. Each upload is stamped with the backup run id.
 * Failure cleanup may delete an object only when that stamp matches.
 * If-None-Match is sent on PutObject and CompleteMultipartUpload, which is
 * where this SDK models conditional create. CreateMultipartUpload has no such field.
 */
import { Readable } from "node:stream";

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";

import type { BackupObjectInfo, UploadHandle } from "./run";

/** User metadata key. S3 stores and returns it in lowercase. */
export const BACKUP_RUN_METADATA_KEY = "backup-run-id";

export type BackupS3Target = {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};

type Send = S3Client["send"];

export function backupS3Client(target: BackupS3Target): S3Client {
  return new S3Client({
    region: target.region,
    endpoint: target.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: target.accessKeyId,
      secretAccessKey: target.secretAccessKey,
    },
  });
}

export function isMissingObjectError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String(error.name) : "";
  if (name === "NotFound" || name === "NoSuchKey" || name === "NotFoundError") return true;
  const metadata = "$metadata" in error
    ? (error as { $metadata?: { httpStatusCode?: number } }).$metadata
    : undefined;
  return metadata?.httpStatusCode === 404;
}

function isNoSuchUpload(error: unknown): boolean {
  if (isMissingObjectError(error)) return true;
  const name = error && typeof error === "object" && "name" in error ? String(error.name) : "";
  return name === "NoSuchUpload";
}

function runIdFromMetadata(metadata: Record<string, string> | undefined): string | null {
  if (!metadata) return null;
  const value = metadata[BACKUP_RUN_METADATA_KEY] ?? metadata[BACKUP_RUN_METADATA_KEY.toLowerCase()];
  return value || null;
}

export async function headBackupObject(
  client: S3Client,
  bucket: string,
  key: string,
  signal?: AbortSignal,
): Promise<BackupObjectInfo | null> {
  try {
    const head = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: signal },
    );
    return {
      size: head.ContentLength ?? null,
      runId: runIdFromMetadata(head.Metadata),
    };
  } catch (error) {
    if (isMissingObjectError(error)) return null;
    throw error;
  }
}

export async function deleteBackupObject(
  client: S3Client,
  bucket: string,
  key: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await client.send(
      new DeleteObjectCommand({ Bucket: bucket, Key: key }),
      { abortSignal: signal },
    );
  } catch (error) {
    if (isMissingObjectError(error)) return;
    throw error;
  }
}

export async function listBackupKeys(
  client: S3Client,
  bucket: string,
  prefix: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: prefix,
      ContinuationToken: token,
    }), { abortSignal: signal });
    for (const item of page.Contents ?? []) {
      if (item.Key) keys.push(item.Key);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

/**
 * Track upload requests even if lib-storage's done() rejects early. A failed
 * local request can have committed at the server before the response was lost.
 */
function trackSends(client: S3Client, signal: AbortSignal) {
  const inflight = new Set<Promise<void>>();
  let uploadId: string | null = null;
  let unconfirmed = false;
  let mayBeComplete = false;
  const send = ((command: Parameters<Send>[0], options?: Parameters<Send>[1]) => {
    const commitsObject = command instanceof PutObjectCommand || command instanceof CompleteMultipartUploadCommand;
    const createsUpload = command instanceof CreateMultipartUploadCommand;
    // The SDK's abort type is a structural subset of the DOM signal.
    const current = options?.abortSignal as AbortSignal | undefined;
    const pending = client.send(command, {
      ...options,
      abortSignal: current ? AbortSignal.any([current, signal]) : signal,
    } as Parameters<Send>[1]);
    const tracked = pending.then((result) => {
      if (createsUpload && "UploadId" in result && typeof result.UploadId === "string") uploadId = result.UploadId;
      if (commitsObject) mayBeComplete = true;
    }, (error: { $metadata?: { httpStatusCode?: number; attempts?: number } } | undefined) => {
      if (!commitsObject && !createsUpload && !(command instanceof UploadPartCommand)) return;
      const status = error?.$metadata?.httpStatusCode;
      const attempts = error?.$metadata?.attempts ?? 1;
      if (!status || status < 400 || status >= 500 || status === 408 || attempts > 1) {
        unconfirmed = true;
        if (commitsObject) mayBeComplete = true;
      }
    });
    inflight.add(tracked);
    void tracked.finally(() => inflight.delete(tracked));
    return pending;
  }) as Send;
  return {
    // Upload uses only send and config. Keep its interception local so normal
    // HEAD and DELETE calls remain independent of upload cancellation.
    client: Object.assign(Object.create(client) as S3Client, { send }),
    async settled() {
      while (inflight.size > 0) {
        await Promise.all([...inflight]);
      }
    },
    uploadId: () => uploadId,
    unconfirmed: () => unconfirmed,
    mayBeComplete: () => mayBeComplete,
  };
}

/**
 * Stream a dump into the backup bucket. The object metadata is this run's id.
 * If-None-Match=* asks the store to create the object only when the key is free.
 */
export function startBackupUpload(input: {
  client: S3Client;
  bucket: string;
  key: string;
  body: Readable;
  runId: string;
  signal?: AbortSignal;
}): UploadHandle {
  const cancel = new AbortController();
  const signal = input.signal ? AbortSignal.any([input.signal, cancel.signal]) : cancel.signal;
  const tracker = trackSends(input.client, signal);
  const upload = new Upload({
    client: tracker.client,
    params: {
      Bucket: input.bucket,
      Key: input.key,
      Body: input.body,
      ContentType: "application/octet-stream",
      Metadata: { [BACKUP_RUN_METADATA_KEY]: input.runId },
      IfNoneMatch: "*",
    },
    queueSize: 4,
    partSize: 8 * 1024 * 1024,
    leavePartsOnError: true,
  });

  let abortFailure: string | null = null;
  let abortPromise: Promise<void> | null = null;
  let resolveSettled: () => void = () => undefined;
  const settled = new Promise<void>((resolve) => {
    resolveSettled = resolve;
  });

  const doAbort = async () => {
    cancel.abort();
    try {
      await upload.abort();
      await tracker.settled();
      const uploadId = tracker.uploadId();
      if (uploadId) {
        try {
          await input.client.send(new AbortMultipartUploadCommand({
            Bucket: input.bucket,
            Key: input.key,
            UploadId: uploadId,
          }), { abortSignal: AbortSignal.timeout(10_000) });
        } catch (error) {
          if (!isNoSuchUpload(error)) {
            abortFailure = error instanceof Error && error.message
              ? error.message
              : "AbortMultipartUpload failed";
          }
        }
      }
      await tracker.settled();
    } finally {
      // A throw while aborting must still release cleanup. Otherwise `settled`
      // never resolves and the run waits out the cleanup deadline.
      resolveSettled();
    }
  };

  const abortOnce = () => {
    if (!abortPromise) abortPromise = doAbort();
    return abortPromise;
  };

  const onAbort = () => { void abortOnce().catch(() => undefined); };
  if (input.signal?.aborted) onAbort();
  else input.signal?.addEventListener("abort", onAbort, { once: true });

  const done = upload.done().then(async () => {
    await tracker.settled();
    resolveSettled();
  }).catch(async (error: unknown) => {
    await abortOnce();
    throw error;
  }).finally(() => input.signal?.removeEventListener("abort", onAbort));

  return {
    done: done.then(() => undefined),
    abort: abortOnce,
    settled,
    uploadId: tracker.uploadId,
    abortFailure: () => abortFailure,
    cleanupUnconfirmed: tracker.unconfirmed,
    objectMayBeComplete: tracker.mayBeComplete,
  };
}
