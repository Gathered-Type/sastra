import { afterEach, describe, expect, it, vi } from "vitest";

const runScheduledTick = vi.fn();
vi.mock("@/lib/cron/scheduled", () => ({ runScheduledTick }));

const { POST } = await import("@/app/api/cron/database-backup/route");

const previousSecret = process.env.CRON_SECRET;

afterEach(() => {
  runScheduledTick.mockReset();
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
});

function request(authorization?: string) {
  return new Request("http://localhost/api/cron/database-backup", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });
}

describe("database backup cron route", () => {
  it("rejects a request without the scheduler secret", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    const missing = await POST(request());
    const wrong = await POST(request("Bearer not-the-secret"));
    delete process.env.CRON_SECRET;
    const unset = await POST(request("Bearer cron-test-secret"));
    expect(missing.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unset.status).toBe(401);
    expect(runScheduledTick).not.toHaveBeenCalled();
  });

  it("runs the backup check when the scheduler secret matches", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    runScheduledTick.mockResolvedValue({
      ran: [{ name: "database-backup", ok: true, note: "not due", result: { skipped: "not-due" } }],
      nextDueAt: null,
    });
    const response = await POST(request("Bearer cron-test-secret"));
    expect(response.status).toBe(200);
    expect(runScheduledTick).toHaveBeenCalledOnce();
  });
});
