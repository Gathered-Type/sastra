import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const saveBackupSettings = vi.fn(async () => undefined);
const startManualBackup = vi.fn(async () => ({
  ok: true,
  outcome: "succeeded" as const,
  note: "Backup saved.",
  result: {},
}));
const loadBackupPageData = vi.fn(async () => {
  throw new Error("page data should not load");
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, cache: <T extends (...args: never[]) => unknown>(fn: T) => fn };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/auth/auth", () => ({
  auth: { api: { getSession: () => session() } },
}));
vi.mock("@/lib/backup/service", () => ({
  saveBackupSettings,
  startManualBackup,
  loadBackupPageData,
}));

const { saveDatabaseBackupSettings, backUpDatabaseNow } = await import("./actions");
const { default: DatabaseBackupsPage } = await import("@/app/(app)/settings/backups/page");

function signedIn(role: string) {
  session.mockResolvedValue({
    user: { id: "user-1", role, isActive: true, timezone: "UTC" },
  });
}

describe("database backup authorization", () => {
  beforeEach(() => {
    session.mockReset();
    saveBackupSettings.mockClear();
    startManualBackup.mockClear();
    loadBackupPageData.mockClear();
  });

  it("denies the backups page to anyone who is not a super admin", async () => {
    signedIn("admin");
    await expect(DatabaseBackupsPage()).rejects.toThrow("REDIRECT:/dashboard");
    expect(loadBackupPageData).not.toHaveBeenCalled();
  });

  it("denies both backup actions to a workspace admin", async () => {
    signedIn("admin");
    await expect(saveDatabaseBackupSettings({ frequency: "monthly", retention: 12 })).rejects.toThrow("REDIRECT:/dashboard");
    await expect(backUpDatabaseNow()).rejects.toThrow("REDIRECT:/dashboard");
    expect(saveBackupSettings).not.toHaveBeenCalled();
    expect(startManualBackup).not.toHaveBeenCalled();
  });

  it("lets a super admin save settings and start a backup", async () => {
    signedIn("super_admin");
    await expect(saveDatabaseBackupSettings({ frequency: "weekly", retention: 4 })).resolves.toEqual({ ok: true });
    await expect(backUpDatabaseNow()).resolves.toMatchObject({ ok: true });
    expect(saveBackupSettings).toHaveBeenCalledOnce();
    expect(startManualBackup).toHaveBeenCalledWith("user-1");
  });
});
