import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), requireUser: vi.fn() }));
vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const db = drizzle(mocks.execute);
  // The proxy executes real Drizzle queries but has no transaction transport.
  return { db: Object.assign(db, { transaction: async (run: (tx: typeof db) => Promise<unknown>) => run(db) }) };
});
vi.mock("@/lib/auth/guards", () => ({ requireUser: mocks.requireUser }));

import { markAssistantRead } from "./read-actions";

const message = "01923f4e-7b2a-7c3d-8e4f-5a6b7c8d9e01";
const newer = "01923f4e-7b2a-7c3d-8e4f-5a6b7c8d9e09";
const alert = "01923f4e-7b2a-7c3d-8e4f-5a6b7c8d9e02";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ user: { id: "reader" } });
  mocks.execute.mockImplementation(async (query: string) => {
    // Another tab already saved a newer position.
    if (query.startsWith('insert into "assistant_reads"')) return { rows: [[newer]] };
    if (query.startsWith('update "notifications"')) return { rows: [[alert]] };
    return { rows: [[message]] };
  });
});

describe("assistant read position", () => {
  it("saves the position and clears only this person's morning-summary alerts it has passed", async () => {
    const receipt = await markAssistantRead(message);
    const [lookup, save, acknowledge] = mocks.execute.mock.calls;
    expect(lookup[1]).toEqual([message, "reader", 1]);
    // Structural checks: the proxy does not run PostgreSQL. They guard that a
    // delayed receipt keeps the newer position, and that the alert update
    // stays inside the reader's own unread summary alerts up to that position.
    expect(save[0]).toContain('insert into "assistant_reads"');
    expect(save[0]).toContain('on conflict ("user_id") do update');
    expect(save[0]).toContain('greatest("assistant_reads"."last_read_message_id"');
    expect(acknowledge[0]).toMatch(/^update "notifications" set "read_at" = \$1 where/);
    expect(acknowledge[0]).toContain('"notifications"."user_id" = $2');
    expect(acknowledge[0]).toContain('"notifications"."read_at" is null');
    expect(acknowledge[0]).toContain('"notifications"."type" = $3');
    expect(acknowledge[0]).toContain(`"assistant_morning_summaries"."local_date" = ("notifications"."data" ->> 'localDate')`);
    expect(acknowledge[0]).toContain('"assistant_morning_summaries"."message_id" <= $5');
    expect(acknowledge[1]).toEqual([expect.any(String), "reader", "assistant_morning_summary", "reader", newer]);
    expect(receipt).toEqual({ userId: "reader", readAt: acknowledge[1][0], notificationIds: [alert] });
  });

  it("rejects a message outside the person's own conversation before saving or clearing alerts", async () => {
    mocks.execute.mockResolvedValue({ rows: [] });
    await expect(markAssistantRead(message)).rejects.toThrow("Message not found");
    expect(mocks.execute).toHaveBeenCalledOnce();
  });
});
