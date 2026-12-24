/** Use a migrated, disposable PostgreSQL database. All fixture writes roll back. */
import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

const service = vi.hoisted(() => ({
  db: null as unknown, queue: [] as Array<() => Promise<unknown>>,
  fetch: vi.fn(), model: vi.fn(), save: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ get db() { return service.db; } }));
vi.mock("@/lib/after-response", () => ({
  runAfterResponse(label: string, task: () => Promise<unknown>) {
    if (label === "reply tracking") service.queue.push(task);
  },
}));
vi.mock("./imap", () => ({ fetchNewMessages: service.fetch }));
vi.mock("./config", () => ({ getCaptureMailbox: async () => "inbox@example.test" }));
vi.mock("@/lib/r2", () => ({ putObject: service.save, MAX_FILE_BYTES: 25_000_000 }));
vi.mock("@/lib/ai/typesafe", () => ({ jevJudge: async () => null }));
vi.mock("@/lib/ai/keys", () => ({ resolveOpenRouterApiKey: async () => "test-only" }));
vi.mock("openai", () => ({ default: class { chat = { completions: { create: service.model } }; } }));
vi.mock("@/lib/auth/operation-actor", () => ({ requireRole: vi.fn() }));

import { aiStructured } from "@/lib/ai/openrouter";
import { getUnifiedUsageTotals } from "@/lib/ai/usage-queries";
import { getWorkspaceAiBudgetStatus } from "@/lib/ai/usage";
import { getThread } from "@/lib/email/queries";
import { runReplyTrackingQueue } from "@/lib/email/reply-tracking";
import { runCaptureSync } from "./sync";

const url = process.env.GMAIL_COST_TEST_URL;

describe.skipIf(!url)("Gmail intake against PostgreSQL with fake providers", () => {
  it("pays only for substantive requests, batches reply checks, and skips duplicate deliveries", async () => {
    const sql = postgres(url!, { max: 1 });
    try {
      service.db = drizzle(sql);
      await sql`begin`;
      await sql`insert into "user"(id,name,email,role) values ('reader','Alex','alex@example.test','manager')`;
      service.model.mockResolvedValue({
        choices: [{ message: { content: "{}" } }], usage: { cost: 0.001 },
      });
      const messages = Array.from({ length: 50 }, (_, i) => ({
        uid: i + 1, providerThreadId: "same-thread",
        source: Buffer.from([
          "From: Writer <writer@outside.test>", "To: Alex <alex@example.test>",
          "Subject: Re: Manuscript", "Message-ID: <letter-" + i + "@outside.test>",
          "Date: " + new Date(Date.now() - (60 - i) * 1000).toUTCString(), "",
          i % 5 ? "Thank you!" : "Thanks, please send the translation agreement.",
          "", "On Tuesday Alex wrote:", "> Please do not reprocess this older request.",
        ].join("\r\n")),
      }));
      service.fetch.mockResolvedValue({ messages, uidValidity: "47", lastUid: 50 });
      const events = await runCaptureSync();
      expect(events).toHaveLength(50);
      for (const job of service.queue) await job();
      expect(service.queue).toHaveLength(1);
      expect(service.model).toHaveBeenCalledTimes(20);
      for (const [body, options] of service.model.mock.calls) {
        expect(options.maxRetries).toBe(0);
        expect(body.messages[1].content).not.toContain("Please do not reprocess");
      }
      expect(await runCaptureSync()).toEqual([]);
      expect(service.save).toHaveBeenCalledTimes(50);
      expect(service.queue).toHaveLength(1);
      expect(service.model).toHaveBeenCalledTimes(20);

      // A failed delivery must not be skipped even if a later UID is available.
      service.fetch.mockResolvedValueOnce({
        messages: [
          { ...messages[0], uid: 51 },
          { ...messages[0], uid: 52, source: null },
          { ...messages[0], uid: 53 },
        ],
        uidValidity: "47",
      });
      await expect(runCaptureSync()).rejects.toThrow(/UID 52/);
      const [cursor] = await sql`select history_id from gmail_accounts where mailbox='inbox@example.test'`;
      expect(cursor.history_id).toBe("47:51");

      const id = events[0].threadRowId;
      const all = (await getThread(id))!.messages;
      const page = await getThread(id, { limit: 5, offset: 0 });
      expect(all).toHaveLength(50);
      expect(page?.messages).toEqual(all.slice(-5));
      expect(page?.hasOlder).toBe(true);
      const first = await getThread(id, { limit: 5, offset: 0, messageId: all[0].id });
      expect(first?.messages).toEqual([all[0]]);

      // Earlier workers wrote these task costs as member events without a
      // matching chat charge. Normal chat usage is mirrored and counts once.
      await sql`insert into ai_usage_events(provider,scope,feature,operation,cost_usd) values
        ('openrouter','member','correspondence','classify_forwarded_task',1),
        ('openrouter','member','assistant','turn',2)`;
      await sql`insert into assistant_usage(user_id,cost_usd) values ('reader',2)`;
      await sql`insert into ai_usage_settings(id,workspace_ai_monthly_budget_usd) values ('workspace',1)
        on conflict(id) do update set workspace_ai_monthly_budget_usd=1`;
      expect((await getWorkspaceAiBudgetStatus()).blocked).toBe(true);
      const totals = await getUnifiedUsageTotals("month");
      expect(totals.workspaceOpenrouterSpendUsd).toBeCloseTo(1.02);
      expect(totals.memberOpenrouterSpendUsd).toBe(2);
      await sql`update email_messages set reply_reviewed_at=null,reply_review_attempts=0 where gmail_message_id='<letter-0@outside.test>'`;
      await runReplyTrackingQueue();
      const [pending] = await sql`select reply_reviewed_at,reply_review_attempts from email_messages where gmail_message_id='<letter-0@outside.test>'`;
      expect(pending).toMatchObject({ reply_reviewed_at: null, reply_review_attempts: 0 });
      expect(service.model).toHaveBeenCalledTimes(20);

      // A burst should not allow all callers to pass the same stale budget check.
      await sql`update ai_usage_settings set workspace_ai_monthly_budget_usd = 1.0205`;
      const burst = await Promise.allSettled(Array.from({ length: 12 }, () =>
        aiStructured("email_project_signal", [], { name: "test", schema: {} }, {
          metering: { scope: "workspace", feature: "correspondence", operation: "classify_new_project" },
        })));
      const admitted = burst.filter(result => result.status === "fulfilled").length;
      expect(admitted).toBeGreaterThan(0);
      expect(admitted).toBeLessThanOrEqual(2);
      expect(service.model).toHaveBeenCalledTimes(20 + admitted);

      // A transient failure is retried once. The SDK cannot add more attempts.
      await sql`update ai_usage_settings set workspace_ai_monthly_budget_usd = 10`;
      service.model.mockRejectedValueOnce({ status: 503 }).mockRejectedValueOnce({ status: 503 });
      await expect(aiStructured("email_project_signal", [], { name: "test", schema: {} }, {
        metering: { scope: "workspace", feature: "correspondence", operation: "classify_new_project" },
      })).rejects.toMatchObject({ status: 503 });
      expect(service.model).toHaveBeenCalledTimes(22 + admitted);
    } finally {
      await sql`rollback`;
      await sql.end();
    }
  }, 30_000);
});
