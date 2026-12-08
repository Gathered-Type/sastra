/**
 * Stop an in-flight backup when the process is asked to shut down.
 * The hook does not exit the process. The app server still handles that.
 */
let abortActive: (() => void) | null = null;
let hooksInstalled = false;

export function setBackupAbort(abort: (() => void) | null): void {
  abortActive = abort;
}

export function abortActiveBackup(): void {
  abortActive?.();
}

export function installBackupShutdownHooks(): void {
  if (hooksInstalled) return;
  hooksInstalled = true;
  const stop = () => {
    abortActiveBackup();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
