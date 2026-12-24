/** Opt in with PERSONAL_REMINDER_TEST_URL pointing at a disposable PostgreSQL database. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type postgres from "postgres";

import { personalReminderTools, runPersonalReminders } from "./personal-reminders";
import type { ToolContext } from "./tools";

const env = vi.hoisted(() => ({
  url: process.env.PERSONAL_REMINDER_TEST_URL,
  schema: `reminder_test_${crypto.randomUUID().replaceAll("-", "")}`,
  client: undefined as ReturnType<typeof postgres> | undefined,
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/db")>();
  if (!env.url) return original;
  const { default: connect } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  env.client = connect(env.url, { connection: { search_path: env.schema, TimeZone: "America/Los_Angeles" } });
  return { ...original, db: drizzle(env.client, { schema: original.schema }) };
});

const sql = env.client;

const [create, list, manage] = personalReminderTools;
const owner: ToolContext = { userId: "owner", role: "manager", timezone: "UTC" };
const teammate: ToolContext = { userId: "teammate", role: "member", timezone: "UTC" };
const projectId = randomUUID();
const taskId = randomUUID();

async function approve(tool: typeof create, ctx: ToolContext, fields: Record<string, unknown>, id = randomUUID()) {
  const args: Record<string, unknown> = { ...fields };
  await tool.preview!(ctx, args);
  return JSON.parse(await tool.run({ ...ctx, actionIdempotencyKey: id, reviewedFingerprint: String(args.__fingerprint) }, fields));
}

async function posts() {
  return sql!<{ user_id: string; content: string }[]>`select user_id, content from assistant_messages`;
}

describe.skipIf(!env.url)("private reminders against PostgreSQL", () => {
  beforeAll(async () => {
    await sql!`create schema ${sql!(env.schema)}`;
    await sql!.unsafe(`
      create table "user" (id text primary key, role text, timezone text, is_active bool, is_bot bool);
      create table assistant_settings (user_id text primary key, enabled bool);
      create table assistant_messages (id uuid primary key, user_id text, role text, content text,
        tool_calls jsonb, tool_call_id text, tool_name text, status text, model text, cost_usd float,
        created_at timestamp default now());
      create table assistant_personal_reminders (id uuid primary key, user_id text references "user"(id),
        target jsonb, note text, remind_at timestamptz, status text default 'active', next_check_at timestamptz,
        delivered_message_id uuid references assistant_messages(id) on delete set null,
        created_at timestamptz default now(), updated_at timestamptz default now());
      create table projects (id uuid primary key, title text, slug text);
      create table phases (id uuid primary key, project_id uuid, name text);
      create table tasks (id uuid primary key, title text, project_id uuid, assigned_to text, created_by text,
        status text, phase_id uuid);
      create table rights_items (id uuid default gen_random_uuid() primary key, project_id uuid, license_status text);
      create table funding_receipts (id uuid default gen_random_uuid() primary key, project_id uuid,
        amount numeric, created_at timestamp default now());
    `);
  });

  beforeEach(async () => {
    await sql!`truncate assistant_personal_reminders, assistant_messages, assistant_settings, "user", projects, phases, tasks, rights_items, funding_receipts`;
    await sql!`insert into "user" values ('owner', 'manager', 'UTC', true, false), ('teammate', 'member', 'UTC', true, false)`;
    await sql!`insert into projects values (${projectId}, 'The Alder Almanac', 'alder-almanac')`;
    await sql!`insert into tasks (id, title, project_id, assigned_to, created_by, status) values (${taskId}, 'Prepare artwork', null, 'teammate', 'teammate', 'todo')`;
  });

  afterAll(async () => {
    if (!sql) return;
    try { await sql`drop schema if exists ${sql(env.schema)} cascade`; }
    finally { await sql.end(); }
  });

  it("requires approval and scopes listing and management to the owner", async () => {
    const args = { kind: "task_completed", taskId };
    await expect(create.run(teammate, args)).rejects.toThrow("approve");
    const { id } = await approve(create, teammate, args);
    expect(JSON.parse(await list.run(owner, {})).reminders).toEqual([]);
    await expect(manage.preview!(owner, { id, action: "cancel" })).rejects.toThrow("not found");
    await approve(manage, teammate, { id, action: "cancel" });
    expect(JSON.parse(await list.run(teammate, { status: "cancelled" })).reminders[0].id).toBe(id);
  });

  it("does not deliver when a standalone task leaves the owner's access", async () => {
    const { id } = await approve(create, teammate, { kind: "task_completed", taskId, note: "Review the artwork" });
    await sql!`update tasks set assigned_to = 'owner', created_by = 'owner', status = 'done' where id = ${taskId}`;
    expect(await runPersonalReminders(new Date())).toBe(0);
    expect(await posts()).toEqual([]);
    const [row] = JSON.parse(await list.run(teammate, {})).reminders;
    expect(row).toMatchObject({ id, status: "unavailable", targetAvailable: false });
    expect(row).not.toHaveProperty("note");
  });

  it("waits for a new receipt and posts only once across concurrent ticks and retries", async () => {
    await sql!`insert into funding_receipts (project_id, amount, created_at) values (${projectId}, 40, now() - interval '1 day')`;
    const { id } = await approve(create, owner, { kind: "funding_received", projectId });
    expect(await runPersonalReminders(new Date())).toBe(0);
    await sql!`insert into funding_receipts (project_id, amount) values (${projectId}, 25)`;
    const tick = new Date(Date.now() + 16 * 60_000);
    const counts = await Promise.all([runPersonalReminders(tick), runPersonalReminders(tick)]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(await posts()).toEqual([{ user_id: owner.userId, content: expect.stringContaining("/projects/alder-almanac/budget") }]);
    await sql!`delete from assistant_messages`;
    expect(await runPersonalReminders(tick)).toBe(0);
    expect(JSON.parse(await list.run(owner, { status: "delivered" })).reminders[0].id).toBe(id);
  });

  it("respects the Assistant switch and resolves a deadline quietly if there is a recorded receipt", async () => {
    const at = new Date(Date.now() + 60_000).toISOString();
    const { id } = await approve(create, owner, { kind: "funding_received", projectId, at });
    await sql!`insert into assistant_settings values ('owner', false)`;
    const tick = new Date(Date.now() + 120_000);
    expect(await runPersonalReminders(tick)).toBe(0);
    expect(await sql!`select status from assistant_personal_reminders where id = ${id}`).toEqual([{ status: "active" }]);
    await sql!`update assistant_settings set enabled = true where user_id = 'owner'`;
    await sql!`insert into funding_receipts (project_id, amount) values (${projectId}, 25)`;
    expect(await runPersonalReminders(tick)).toBe(0);
    expect(await posts()).toEqual([]);
    expect(JSON.parse(await list.run(owner, { status: "resolved" })).reminders[0].id).toBe(id);
  });

  it("checks current workspace roles and skips agreement evidence already on file", async () => {
    const args = { kind: "signed_license", projectId };
    await expect(create.preview!({ ...teammate, role: "manager" }, args)).rejects.toThrow("lack access");
    const { id } = await approve(create, owner, args);
    await sql!`insert into rights_items (project_id, license_status) values (${projectId}, 'signed')`;
    await expect(create.preview!(owner, args)).rejects.toThrow("already recorded");
    await sql!`update "user" set role = 'member' where id = 'owner'`;
    expect(await runPersonalReminders(new Date())).toBe(0);
    expect(await posts()).toEqual([]);
    expect(JSON.parse(await list.run(owner, {})).reminders[0]).toMatchObject({ id, status: "unavailable" });
  });

  it("waits for actual work to complete in a translation stage", async () => {
    const phaseId = randomUUID();
    await sql!`insert into phases values (${phaseId}, ${projectId}, 'Translation')`;
    await approve(create, teammate, { kind: "translation_completed", projectId });
    expect(await runPersonalReminders(new Date())).toBe(0);
    await sql!`update tasks set phase_id = ${phaseId}, project_id = ${projectId}, status = 'done' where id = ${taskId}`;
    expect(await runPersonalReminders(new Date(Date.now() + 16 * 60_000))).toBe(1);
    expect(await posts()).toEqual([{ user_id: teammate.userId, content: expect.stringContaining("/projects/alder-almanac#work-plan") }]);
  });
});
