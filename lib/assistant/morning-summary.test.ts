import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), getMyTasks: vi.fn(), notify: vi.fn() }));
vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const db = drizzle(mocks.execute);
  return { db: Object.assign(db, { transaction: (run: (tx: typeof db) => Promise<unknown>) => run(db) }) };
});
vi.mock("@/lib/chat/follow-through", () => ({ listChatFollowThrough: async () => [], readChatFor: async () => {} }));
vi.mock("@/lib/email/reply-tracking", () => ({ counterpartyNames: async () => new Map() }));
vi.mock("@/lib/notifications", () => ({ notify: mocks.notify }));
vi.mock("@/lib/tasks/queries", () => ({ getMyTasks: mocks.getMyTasks }));
vi.mock("@/lib/workspace/queries", () => ({}));

import type { WorkspaceSettings } from "@/lib/workspace/queries";

import { postDueMorningSummaries } from "./morning-summary";

it("counts an optional-only summary once when overlapping scheduler runs reach the insert", async () => {
  const workspace = { timezone: "UTC", workDays: [1, 2, 3, 4, 5], workHoursStart: 450, workHoursEnd: 990 } as WorkspaceSettings;
  const taskId = "8ac6806f-b660-4b92-a718-fea24039a07e";
  const assignedAt = new Date("2036-03-23T14:00:00Z");
  const key = `teammate:${taskId}:${assignedAt.toISOString()}`;
  mocks.getMyTasks.mockResolvedValue([{
    id: taskId, title: "Review cover proofs", status: "todo", assignedTo: "reader", assignedBy: "teammate",
    assignedAt, assignmentSource: "direct", dueDate: null, blockedByTitle: null, projectTitle: null,
  }]);
  let writes = 0;
  mocks.execute.mockImplementation(async (query: string) => {
    if (query.includes('from "user"')) return { rows: [["reader", "Sam", "member", null, null, null, 1, false]] };
    if (query.startsWith('insert into "assistant_morning_summaries"')) {
      // The proxy returns the same success/conflict shapes as ON CONFLICT RETURNING.
      writes += 1;
      return { rows: writes === 1 ? [["summary"]] : [] };
    }
    return { rows: [] };
  });

  const now = new Date("2036-04-07T08:00:00Z");
  const results = await Promise.all([postDueMorningSummaries(now, workspace), postDueMorningSummaries(now, workspace)]);
  expect(results.map(({ posted }) => posted).sort()).toEqual([0, 1]);
  expect(mocks.notify).not.toHaveBeenCalled();
  const attempts = mocks.execute.mock.calls.filter(([query]) => query.startsWith('insert into "assistant_morning_summaries"'));
  expect(attempts).toHaveLength(2);
  // Drizzle encodes the text array before the proxy sees the insert parameters.
  expect(attempts[0][1]).toContain(`{"${key}"}`);
});
