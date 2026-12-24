import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const mocks = vi.hoisted(() => ({ select: vi.fn(), suggestions: vi.fn(), followUps: vi.fn(), correspondence: vi.fn(), replies: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { select: mocks.select } }));
vi.mock("@/lib/email/task-suggestions", () => ({ listPendingEmailTaskSuggestionsForUser: mocks.suggestions }));
vi.mock("@/lib/email/follow-ups", () => ({
  listMyExternalFollowUps: mocks.followUps,
  externalFollowUpEffectiveDueAt: (item: { snoozedUntil: Date | null; dueAt: Date }) => item.snoozedUntil ?? item.dueAt,
}));
vi.mock("@/lib/email/queries", () => ({ countThreadsNeedingReview: mocks.correspondence }));
vi.mock("@/lib/email/reply-items", () => ({ countReplyItemsNeedingOwner: mocks.replies }));
import { getNavigationBadgeCounts } from "./badge-queries";

const captured = new Map<string, { sql: string; params: unknown[] }>();
const now = new Date("2037-06-23T03:10:00Z"); // Still June 22 in Vancouver.

beforeEach(() => {
  vi.resetAllMocks();
  captured.clear();
  mocks.correspondence.mockResolvedValue(4);
  mocks.replies.mockResolvedValue(2);
  mocks.suggestions.mockResolvedValue([{ id: "reviewable-suggestion" }]);
  mocks.followUps.mockResolvedValue([
    { dueAt: new Date("2037-06-22T00:00:00Z"), snoozedUntil: null },
    { dueAt: new Date("2037-06-22T00:00:00Z"), snoozedUntil: new Date("2037-06-29T00:00:00Z") },
  ]);
  mocks.select.mockImplementation(() => {
    let table = "";
    const conditions: SQL[] = [];
    const query = {
      from(value: Parameters<typeof getTableName>[0]) { table = getTableName(value); return query; },
      leftJoin(_table: unknown, condition: SQL) { conditions.push(condition); return query; },
      innerJoin(_table: unknown, condition: SQL) { conditions.push(condition); return query; },
      where(condition: SQL) { conditions.push(condition); return query; },
      then(resolve: (rows: unknown[]) => void) {
        captured.set(table, new PgDialect().sqlToQuery(sql.join(conditions, sql` and `)));
        resolve(table === "tasks" ? [
          { status: "todo", assignedTo: "me", dueDate: "2037-06-22" },
          { status: "todo", assignedTo: "me", dueDate: "2037-06-23" },
        ] : [{ count: table === "chat_channels" ? 7 : table === "assistant_messages" ? 2 : 1 }]);
      },
    };
    return query;
  });
});

describe("personal badge queries", () => {
  it("uses workspace-local today, the reviewable queue, only due manager follow-ups, and replies owed", async () => {
    expect(await getNavigationBadgeCounts({ id: "me", role: "manager" }, "America/Vancouver", now)).toEqual({
      dueTasks: 1, taskSuggestions: 1, followUps: 3, chat: 7, standups: 1, correspondence: 4, assistant: 2,
    });
    expect(mocks.replies).toHaveBeenCalledWith("me", now);
    expect(mocks.suggestions).toHaveBeenCalledWith("me");
    expect(mocks.followUps).toHaveBeenCalledWith("me");
  });

  it("never queries sensitive correspondence follow-ups for a member", async () => {
    const counts = await getNavigationBadgeCounts({ id: "me", role: "member" }, "UTC", now);
    expect(counts.followUps).toBe(0);
    expect(mocks.followUps).not.toHaveBeenCalled();
    expect(mocks.replies).not.toHaveBeenCalled();
    expect(counts.correspondence).toBe(0);
    expect(mocks.correspondence).not.toHaveBeenCalled();
  });

  it("scopes unread messages to accessible live channels and excludes self, deleted and read messages", async () => {
    await getNavigationBadgeCounts({ id: "me", role: "member" }, "UTC", now);
    const chat = captured.get("chat_channels")!;
    expect(chat.sql).toContain('"chat_channel_members"."user_id" =');
    expect(chat.sql).toContain('"channel_reads"."user_id" =');
    expect(chat.sql).toContain('"chat_messages"."deleted_at" is null');
    expect(chat.sql).toContain('"chat_messages"."user_id" is null or "chat_messages"."user_id" <>');
    expect(chat.sql).toContain('"chat_messages"."id" > coalesce("channel_reads"."last_read_message_id"');
    expect(chat.sql).toContain('from "project_people"');
    expect(chat.sql).toContain('"project_people"."project_id" = "chat_channels"."project_id"');
    expect(chat.params).toEqual(expect.arrayContaining(["me", "standup", "project", "completed", "cancelled", "general"]));
  });

  it("counts only unread assistant messages in the viewer's own conversation", async () => {
    await getNavigationBadgeCounts({ id: "me", role: "member" }, "UTC", now);
    const assistant = captured.get("assistant_messages")!;
    expect(assistant.sql).toContain('"assistant_messages"."user_id" =');
    expect(assistant.sql).toContain('"assistant_messages"."role" =');
    expect(assistant.sql).toContain(`"assistant_messages"."content" ~ '\\S'`);
    expect(assistant.sql).toMatch(/"assistant_messages"."id" > coalesce\(\s*\(select "assistant_reads"."last_read_message_id" from "assistant_reads" where "assistant_reads"."user_id" = \$4\)/);
    expect(assistant.params).toEqual(["me", "assistant", "awaiting_approval", "me"]);
  });

  it("counts only the viewer's open, active, answerable standups on the standup-local date", async () => {
    await getNavigationBadgeCounts({ id: "me", role: "member" }, "UTC", now);
    const standup = captured.get("standup_runs")!;
    expect(standup.sql).toContain('"standup_runs"."user_id" =');
    expect(standup.sql).toContain('"standups"."is_active" =');
    expect(standup.sql).toContain('"standup_runs"."channel_id" is not null');
    expect(standup.sql).toContain('at time zone "standups"."timezone")::date');
    expect(standup.params).toEqual(["me", "in_progress", true, now.toISOString()]);
  });
});
