import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { expect, it, vi } from "vitest";

import { backupS3Client, headBackupObject, startBackupUpload } from "./storage";

const bucket = "backups";
const key = "sastra/workspace-20261205T070809Z.dump";
const runId = "run-1";

function clientFor(endpoint: string) {
  return backupS3Client({ endpoint, bucket, region: "us-east-1", accessKeyId: "test-key", secretAccessKey: "test-secret" });
}

it("reports a cancelled PUT as unconfirmed even if the key is missing when cleanup checks", async () => {
  const received = Promise.withResolvers<void>();
  let committed = false;
  const server = createServer((request, reply) => {
    if (request.method === "PUT") {
      request.resume();
      request.on("end", () => received.resolve());
      return;
    }
    reply.statusCode = committed ? 200 : 404;
    if (committed) reply.setHeader("content-length", "5");
    reply.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const client = clientFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  const stop = new AbortController();
  try {
    const upload = startBackupUpload({ client, bucket, key, runId, body: Readable.from([Buffer.from("PGDMP")]), signal: stop.signal });
    const outcome = upload.done.catch((error: unknown) => error);
    await received.promise;
    stop.abort();
    await upload.settled;
    expect(await outcome).toMatchObject({ name: "AbortError" });
    expect(await headBackupObject(client, bucket, key)).toBeNull();
    expect(upload.cleanupUnconfirmed?.()).toBe(true);
    expect(upload.objectMayBeComplete?.()).toBe(true);
    committed = true;
    expect(await headBackupObject(client, bucket, key)).toMatchObject({ size: 5 });
  } finally {
    stop.abort();
    client.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("gives multipart abort a separate deadline and reports its failure with the known upload id", async () => {
  const client = clientFor("http://127.0.0.1:1");
  const deadline = new AbortController();
  const abortStarted = Promise.withResolvers<AbortSignal | undefined>();
  const expiration = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
  const send = vi.spyOn(client, "send").mockImplementation((async (command: unknown, options?: { abortSignal?: AbortSignal }) => {
    if (command instanceof CreateMultipartUploadCommand) return { UploadId: "mpu-1" };
    if (command instanceof UploadPartCommand) return { ETag: '"part"' };
    if (command instanceof CompleteMultipartUploadCommand) {
      throw Object.assign(new Error("Completion rejected"), { $metadata: { httpStatusCode: 403 } });
    }
    if (command instanceof AbortMultipartUploadCommand) {
      abortStarted.resolve(options?.abortSignal);
      if (!options?.abortSignal) throw new Error("Missing abort signal");
      const signal = options.abortSignal;
      await new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      return {};
    }
    throw new Error("Unexpected storage request");
  }) as typeof client.send);
  try {
    const body = Readable.from([Buffer.alloc(8 * 1024 * 1024 + 1)]);
    const upload = startBackupUpload({ client, bucket, key, runId, body });
    const outcome = upload.done.catch((error: unknown) => error);
    expect(await abortStarted.promise).toBe(deadline.signal);
    deadline.abort(new Error("Abort deadline"));
    await upload.settled;
    expect(await outcome).toMatchObject({ message: "Completion rejected" });
    expect(upload.uploadId?.()).toBe("mpu-1");
    expect(upload.abortFailure?.()).toBe("Abort deadline");
  } finally {
    deadline.abort();
    expiration.mockRestore();
    send.mockRestore();
    client.destroy();
  }
});
