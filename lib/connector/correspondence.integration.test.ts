import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { database, embedEmailQuery } = vi.hoisted(() => ({
  database: { current: null as unknown },
  embedEmailQuery: vi.fn(),
}));
vi.mock("@/lib/email/search-embeddings", () => ({ embedEmailQuery, EMAIL_EMBEDDING_MODEL: "test-model" }));
vi.mock("@/lib/db", () => ({ get db() { return database.current; } }));
vi.mock("@/lib/chat/pin-actions", () => ({ pinMessage: vi.fn(), unpinMessage: vi.fn() }));
vi.mock("@/lib/email/actions", () => ({
  assignThread: vi.fn(), linkThreadProject: vi.fn(), setThreadStatus: vi.fn(), unlinkThreadProject: vi.fn(),
}));

vi.mock("@/lib/auth/operation-actor", () => ({ requireRole: vi.fn() }));
import { db } from "@/lib/db";
import { checkTaskSource, messageHref, taskSourceHref } from "@/lib/email/task-source";
import { correspondence } from "./correspondence";

const url = process.env.CORRESPONDENCE_TEST_DATABASE_URL;
const ids = {
  main: "a0000000-0000-4000-8000-000000000001",
  split: "a0000000-0000-4000-8000-000000000002",
  shared: "a0000000-0000-4000-8000-000000000003",
  matched: "b0000000-0000-4000-8000-000000000001",
  latest: "b0000000-0000-4000-8000-000000000002",
  sent: "b0000000-0000-4000-8000-000000000003",
  personalSent: "b0000000-0000-4000-8000-000000000004",
  primary: "c0000000-0000-4000-8000-000000000001",
  linked: "c0000000-0000-4000-8000-000000000002",
};

describe.skipIf(!url)("correspondence search against PostgreSQL", () => {
  const sql = postgres(url ?? "", { max: 1, idle_timeout: 0, prepare: false });
  beforeAll(async () => {
    database.current = drizzle(sql);
    // Temporary tables keep the fixtures isolated on this test connection.
    await sql.unsafe(`
      create extension if not exists vector;
      create temp table "user" (id text primary key, email text, email_verified boolean, is_active boolean, is_bot boolean);
      create temp table projects (id uuid primary key, slug text, title text, kind text, status text, priority text,
        due_date date, print_funding_status text, updated_at timestamp);
      create temp table email_threads (id uuid primary key, mailbox text, subject text, status text, last_message_at timestamp,
        assignee_id text, owner_user_id text, updated_at timestamp, project_id uuid);
      create temp table email_thread_projects (thread_id uuid, project_id uuid);
      create temp table email_messages (id uuid primary key default gen_random_uuid(), thread_id uuid, gmail_message_id text,
        from_addr text, to_addrs text[], cc_addrs text[], subject text, sent_at timestamp, direction text, body_text text,
        body_html text, attributed_user_id text, message_id_header text, raw_object_key text, provider_thread_id text,
        forwarded_by_user_id text, forwarder_note text, search_index_dirty boolean default false);
      create temp table email_search (message_id uuid primary key, subject text, authored_text text, history_text text,
        history_kind text, embedding_status text, embedding_model text, embedding vector(1024));
      create temp table tasks (id uuid primary key, title text, project_id uuid);
      create temp table task_email_sources (task_id uuid primary key, message_id uuid);
      create temp table email_task_suggestions (created_task_id uuid, message_id uuid);
      create temp table files (id uuid, original_name text, size_bytes int, status text, purpose text);
      create temp table file_attachments (target_id uuid, target_type text, file_id uuid);
    `);
    await sql`insert into "user" values ('manager', 'Me@Example.test', true, true, false),
      ('shared-account', 'capture@example.test', true, true, false)`;
    await sql`insert into projects (id, slug, title) values
      (${ids.primary}, 'first-book', 'First Book'), (${ids.linked}, 'second-book', 'Second Book')`;
    await sql`insert into email_threads (id, mailbox, subject, status, last_message_at, assignee_id, owner_user_id, project_id)
      values (${ids.main}, 'capture@example.test', 'Permissions', 'open', '2026-12-17', 'manager', 'manager', ${ids.primary}),
        (${ids.split}, 'capture@example.test', 'Legacy subject only', 'open', '2026-12-18', 'manager', 'manager', null),
        (${ids.shared}, 'capture@example.test', 'Sent from Sastra', 'open', '2026-12-19', 'manager', 'manager', null)`;
    await sql`insert into email_thread_projects values (${ids.main}, ${ids.linked})`;
    await sql`insert into email_messages (id, thread_id, gmail_message_id, from_addr, to_addrs, cc_addrs, subject, sent_at, direction, body_text, body_html)
      values (${ids.matched}, ${ids.main}, 'first', ' AUTHOR@example.test ', array['ME@example.test'], array['capture@example.test'],
        'Permissions', '2026-12-16', 'inbound', E'Please review.\\n\\nOn Tuesday A wrote:\\n> Earlier conversation\\n> Bcc: hidden@example.test', null),
        (${ids.latest}, ${ids.main}, 'latest', 'other@example.test', array['anyone@example.test'], array['r1@example.test','r2@example.test','r3@example.test','r4@example.test',
          'r5@example.test','r6@example.test','r7@example.test','r8@example.test','me@example.test'],
        'Re: Permissions', '2026-12-17', 'inbound', 'Received. Quoted private context.', '<p>Received.</p><blockquote>Quoted private context.</blockquote>')`;
    await sql`insert into email_messages (thread_id, gmail_message_id, from_addr, to_addrs, cc_addrs, subject, sent_at, direction,
      attributed_user_id, message_id_header, raw_object_key, forwarded_by_user_id)
      values (${ids.split}, 'split-first', 'author@example.test', array['someone@example.test'], array['me@example.test'],
        'Two participants', '2026-12-17', 'inbound', null, '<split-first>', 'retained', null),
        (${ids.split}, 'split-second', 'other@example.test', array['not-me@example.test'], array['capture@example.test'],
        'Fwd: Two participants', '2026-12-18', 'outbound', 'manager', '<split-second>', 'retained', 'shared-account'),
        (${ids.split}, 'manual:fixture', 'me@example.test', null, null,
        'Manual log', '2026-12-18', 'outbound', 'manager', null, null, null)`;
    await sql`insert into email_messages (id, thread_id, gmail_message_id, from_addr, to_addrs, subject, sent_at, direction,
      attributed_user_id, message_id_header)
      values (${ids.sent}, ${ids.shared}, 'sent', 'capture@example.test', array['reader@example.test'], 'Sent from Sastra',
        '2026-12-19', 'outbound', 'manager', '<sent>'),
        (${ids.personalSent}, ${ids.main}, 'personal-sent', 'ME@example.test', array['author@example.test'], 'Previous message',
        '2026-12-15', 'outbound', null, '<personal-sent>')`;
    await sql`insert into email_search values
      (${ids.matched}, 'Permissions', 'Please review. យើងត្រូវការបោះពុម្ពសៀវភៅ។ Confirm the print quantity before Wednesday.', '', null,
        'ready', 'test-model', ${JSON.stringify([1, ...Array(1023).fill(0)])}::vector),
      (${ids.latest}, 'Re: Permissions', 'Received.', 'Quoted private context. Bcc: example', 'quoted',
        'ready', 'test-model', ${JSON.stringify([0, 1, ...Array(1022).fill(0)])}::vector)`;
    await sql`update email_search set history_text = E'Quoted private context.\nBcc: hidden@example.test\nConfirm the print quantity before Wednesday.'
      where message_id = ${ids.latest}`;
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it("matches headers on one message and keeps a later reply separate from the evidence", async () => {
    const { threads } = await correspondence({
      mailbox: "CAPTURE@example.test", project: "second-book", from: "author@example.test", to: "me@example.test",
      cc: "capture@example.test", query: "Please review",
    }, "manager");
    expect(threads).toMatchObject([{
      id: ids.main,
      href: expect.stringMatching(new RegExp(`/correspondence/${ids.main}$`)),
      projects: [{ slug: "first-book" }, { slug: "second-book", href: expect.stringMatching(/\/projects\/second-book$/) }],
      matchedMessage: {
        id: ids.matched,
        href: expect.stringContaining(`/correspondence/${ids.main}?message=${ids.matched}#message-${ids.matched}`),
        to: ["ME@example.test"], cc: ["capture@example.test"], snippet: expect.stringContaining("Please review."),
      },
      latestMessage: { id: ids.latest, snippet: "Received." },
    }]);
    expect(await correspondence({ from: "author@example.test", to: "not-me@example.test" }, "manager"))
      .toEqual({ threads: [] });
    expect((await correspondence({ recipient: "me@example.test", query: "Received" }, "manager")).threads)
      .toMatchObject([{ matchedMessage: { id: ids.latest, ccCount: 9, recipientIn: ["cc"] } }]);
    expect((await correspondence({ query: "Legacy subject only" }, "manager")).threads)
      .toMatchObject([{ id: ids.split, matchedMessage: null }]);
  });

  it("prefers the authored source, identifies quoted evidence, and filters by the matching message date", async () => {
    const authored = await correspondence({ query: "confirm Wednesday quantity" }, "manager");
    expect(authored.threads[0]).toMatchObject({
      matchedMessage: { id: ids.matched, evidenceType: "authored" },
      latestMessage: { id: ids.latest },
    });
    embedEmailQuery.mockClear();
    const khmer = await correspondence({ query: "បោះពុម្ព" }, "manager");
    expect(embedEmailQuery).not.toHaveBeenCalled();
    expect(khmer.threads[0]?.matchedMessage).toMatchObject({ id: ids.matched, evidenceType: "authored" });
    const quoted = await correspondence({ query: "print quantity", sentFrom: "2026-12-17", sentThrough: "2026-12-17" }, "manager");
    expect(quoted.threads[0]?.matchedMessage).toMatchObject({
      id: ids.latest, evidenceType: "quoted", snippet: expect.stringContaining("print quantity"),
    });
    expect(quoted.threads[0]?.matchedMessage?.snippet).not.toContain("hidden@example.test");
  });

  it("uses semantic evidence only within the eligible messages and tolerates an embedding outage", async () => {
    // A plausible cross-language hit (cosine similarity 0.5).
    embedEmailQuery.mockResolvedValueOnce([0.5, 0, Math.sqrt(0.75), ...Array(1021).fill(0)]);
    const query = "how many copies should we order";
    const semantic = await correspondence({ query, project: "second-book" }, "manager");
    expect(semantic.threads[0]?.matchedMessage).toMatchObject({ id: ids.matched, evidenceType: "semantic" });

    embedEmailQuery.mockResolvedValueOnce([1, ...Array(1023).fill(0)]);
    const excluded = await correspondence({ query, to: "anyone@example.test" }, "manager");
    expect(excluded.threads).toEqual([]);

    embedEmailQuery.mockResolvedValueOnce([0.2, 0, Math.sqrt(0.96), ...Array(1021).fill(0)]);
    expect((await correspondence({ query }, "manager")).threads).toEqual([]);

    embedEmailQuery.mockRejectedValueOnce(new Error("provider down"));
    const unavailable = await correspondence({ query }, "manager");
    expect(unavailable.threads).toEqual([]);
  });

  it("pages ranked threads in the same order and retains older unindexed results", async () => {
    const result = await correspondence({ query: "example.test" }, "manager", true);
    const next = await correspondence({ query: "example.test", offset: 1 }, "manager", true);
    expect(result.threads.length).toBeGreaterThan(1);
    expect(next.threads).toEqual(result.threads.slice(1));

    const unindexed = await correspondence({ query: "Previous message", sentThrough: "2026-12-15" }, "manager");
    expect(unindexed.threads[0]?.matchedMessage).toMatchObject({ id: ids.personalSent, evidenceType: "metadata" });
  });

  it("distinguishes current-user To, Cc and sent from capture and thread ownership", async () => {
    const [direct, copy, sent, capture] = await Promise.all([
      correspondence({ involvement: "direct" }, "manager"),
      correspondence({ involvement: "copy" }, "manager"),
      correspondence({ involvement: "sent" }, "manager"),
      correspondence({ involvement: "copy" }, "shared-account"),
    ]);
    expect(direct.threads.map(thread => thread.matchedMessage?.id)).toEqual([ids.matched]);
    expect(copy.threads.map(thread => thread.id)).toEqual([ids.split, ids.main]);
    expect(sent.threads.map(thread => thread.matchedMessage?.id)).toEqual([ids.sent, ids.personalSent]);
    expect(capture.threads).toEqual([]);
  });

  it("retains the exact task source and guards the same request across assistant and intake approvals", async () => {
    const task = crypto.randomUUID();
    const legacy = crypto.randomUUID();
    await sql`insert into tasks values (${task}, 'Review proof', ${ids.primary}), (${legacy}, 'Reply', null)`;
    await sql`insert into task_email_sources values (${task}, ${ids.matched})`;
    await sql`insert into email_task_suggestions values (${legacy}, ${ids.latest})`;
    expect(await taskSourceHref(task)).toBe(messageHref(ids.main, ids.matched));
    expect(await taskSourceHref(legacy)).toBe(messageHref(ids.main, ids.latest));
    const check = (message: string, title: string, project: string | null) =>
      db.transaction(tx => checkTaskSource(tx, message, title, project));
    await expect(check(ids.matched, " review PROOF ", ids.primary)).rejects.toThrow("already exists");
    await expect(check(ids.latest, "Reply", null)).rejects.toThrow("already exists");
    await expect(check(ids.matched, "Review proof", ids.linked)).resolves.toBeUndefined();
    await expect(check(ids.matched, "Request files", ids.primary)).resolves.toBeUndefined();
  });

  it("reads one exact older message with its existing detail fields and rejects a mismatched thread", async () => {
    const previews = await correspondence({ threadId: ids.main }, "manager", true);
    expect(JSON.stringify(previews)).not.toContain("Earlier conversation");
    expect(previews).toMatchObject({ messages: expect.arrayContaining([
      expect.objectContaining({ id: ids.matched, previewOnly: true, snippet: "Please review." }),
    ]) });
    const result = await correspondence({ messageId: ids.matched, threadId: ids.main }, "manager");
    if (!("messages" in result)) throw new Error("Expected message details");
    expect(result.messages).toMatchObject([{
      id: ids.matched, threadId: ids.main, to: ["ME@example.test"], cc: ["capture@example.test"], truncated: false,
      snippet: "Please review.", text: expect.stringContaining("Earlier conversation"),
    }]);
    expect(JSON.stringify(result)).not.toContain("hidden@example.test");
    expect(result.attachments).toEqual([]);
    expect(await correspondence({ messageId: ids.matched, threadId: ids.split }, "manager")).toEqual({ threads: [] });
  });
});
