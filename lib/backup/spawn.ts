/**
 * Spawn pg_dump without a shell. The exit promise always settles, so a missing
 * executable cannot reject in the background and stop the process.
 */
import { spawn } from "node:child_process";
import { Readable } from "node:stream";

import type { DumpProcess, DumpExit } from "./run";

function emptyStream(): Readable {
  return Readable.from([]);
}

export function spawnPgDump(
  executable: string,
  args: string[],
  env: Record<string, string>,
): DumpProcess {
  const child = spawn(executable, args, {
    env: env as NodeJS.ProcessEnv,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stdout = child.stdout ?? emptyStream();
  const stderr = child.stderr ?? emptyStream();
  // Attach before any await. A missing executable emits 'error' on the next
  // turn; destroying the pipes can emit another 'error' that must have a listener.
  const ignoreStreamError = () => undefined;
  stdout.on("error", ignoreStreamError);
  stderr.on("error", ignoreStreamError);
  let spawnError: NodeJS.ErrnoException | null = null;
  const exited = new Promise<DumpExit>((resolve) => {
    let settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      resolve({ code, error: spawnError });
    };
    child.on("error", (error: NodeJS.ErrnoException) => {
      spawnError = error;
      if (!stdout.destroyed) stdout.destroy(error);
      if (!stderr.destroyed) stderr.destroy(error);
      finish(null);
    });
    child.once("close", (code) => finish(code));
  });
  return {
    stdout,
    stderr,
    exited,
    kill() {
      child.kill("SIGKILL");
    },
  };
}
