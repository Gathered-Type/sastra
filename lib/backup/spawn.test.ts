import { describe, expect, it } from "vitest";

import { spawnPgDump } from "./spawn";

const missing = `/tmp/sastra-no-such-pg-dump-${process.pid}`;

async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
  } catch {
    // A missing executable destroys the pipes.
  }
  return Buffer.concat(chunks).toString("utf8");
}

describe("pg_dump spawn", () => {
  it("settles a missing executable for the version probe and the dump without an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => {
      unhandled.push(error);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      for (const args of [["--version"], ["--format=custom", "--no-owner", "--no-privileges", "--no-password"]]) {
        const child = spawnPgDump(missing, args, { PATH: "/usr/bin:/bin" });
        await readStream(child.stdout);
        await readStream(child.stderr);
        const result = await child.exited;
        expect(result.error && "code" in result.error ? result.error.code : undefined).toBe("ENOENT");
        expect(result.code).toBeNull();
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("gives the child only the environment it was passed", async () => {
    const previousDatabase = process.env.DATABASE_URL;
    const previousSecret = process.env.BACKUP_S3_SECRET_ACCESS_KEY;
    process.env.DATABASE_URL = "postgres://planner:leak@db.example/sastra";
    process.env.BACKUP_S3_SECRET_ACCESS_KEY = "leak-secret";
    try {
      const child = spawnPgDump(process.execPath, [
        "-e",
        "process.stdout.write(JSON.stringify(process.env))",
      ], {
        PATH: process.env.PATH || "",
        PGDATABASE: "sastra",
      });
      const text = await readStream(child.stdout);
      await readStream(child.stderr);
      const result = await child.exited;
      expect(result.error).toBeNull();
      expect(result.code).toBe(0);
      expect(text).toContain("sastra");
      expect(text).not.toContain("leak-secret");
      expect(text).not.toContain("DATABASE_URL");
      expect(text).not.toContain("BACKUP_S3_SECRET_ACCESS_KEY");
    } finally {
      if (previousDatabase === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previousDatabase;
      if (previousSecret === undefined) delete process.env.BACKUP_S3_SECRET_ACCESS_KEY;
      else process.env.BACKUP_S3_SECRET_ACCESS_KEY = previousSecret;
    }
  });
});
