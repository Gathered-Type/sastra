import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { database } = vi.hoisted(() => ({ database: { current: null as unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ get db() { return database.current; } }));

import * as s from "@/lib/db/schema";
import { searchProject } from "./queries";

/** A migrated, disposable database. Everything written here is rolled back. */
const url = process.env.PROJECT_SEARCH_TEST_DATABASE_URL;

describe.skipIf(!url)("project search access against PostgreSQL", () => {
  const sql = postgres(url ?? "", { max: 1, idle_timeout: 0, prepare: false });
  const people = { onProject: randomUUID(), outsider: randomUUID(), manager: randomUUID() };
  const project = { id: randomUUID(), slug: `search-${randomUUID()}` };

  beforeAll(async () => {
    await sql`begin`;
    const db = drizzle(sql, { schema: s });
    database.current = db;
    await db.insert(s.user).values(Object.entries(people).map(([name, id]) => ({
      id, name, email: `${id}@example.test`, role: name === "manager" ? "manager" : "member", isActive: true,
    })) as never);
    await db.insert(s.projects).values({ ...project, title: "Quiet Harbor", kind: "book", status: "active" });
    await db.insert(s.projectPeople).values({ projectId: project.id, userId: people.onProject });
    await db.insert(s.tasks).values({ projectId: project.id, title: "Lantern task", createdBy: people.manager });
    await db.insert(s.invoices).values({ projectId: project.id, invoiceNumber: "Lantern-1", amount: "10.00", issueDate: "2026-12-01", description: "First payment" });

    const attach = async (name: string, targetType: string, targetId: string, fileId?: string) => {
      const id = fileId ?? randomUUID();
      if (!fileId) await db.insert(s.files).values({
        id, r2Key: id, originalName: name, mimeType: "application/pdf", sizeBytes: 1, status: "ready",
        uploadedBy: people.manager, purpose: "workspace_attachment",
      });
      await db.insert(s.fileAttachments).values({ fileId: id, targetType: targetType as never, targetId });
      return id;
    };
    const say = async (channelId: string, content: string) => {
      const id = randomUUID();
      await db.insert(s.chatMessages).values({ id, channelId, userId: people.manager, content });
      return id;
    };
    await attach("Lantern open.pdf", "project", project.id);
    const [chat] = await db.insert(s.chatChannels).values({ projectId: project.id, name: "General", kind: "project" }).returning();
    await attach("Lantern chat.pdf", "message", await say(chat.id, "Lantern message"));

    // Shared in a private channel first, then attached to the project too.
    const [secret] = await db.insert(s.chatChannels).values({ name: "Private", kind: "custom" }).returning();
    await db.insert(s.chatChannelMembers).values({ channelId: secret.id, userId: people.manager });
    const secretFile = await attach("Lantern secret.pdf", "message", await say(secret.id, "Lantern private message"));
    await attach("Lantern secret.pdf", "project", project.id, secretFile);

    const [thread] = await db.insert(s.emailThreads).values({
      gmailThreadId: randomUUID(), mailbox: "books@example.test", subject: "Lantern email", projectId: project.id,
    }).returning();
    await db.insert(s.emailThreadProjects).values({ threadId: thread.id, projectId: project.id });
    const [email] = await db.insert(s.emailMessages).values({
      threadId: thread.id, gmailMessageId: randomUUID(), direction: "inbound", fromAddr: "press@example.test",
      subject: "Lantern email", bodyText: "Hello", sentAt: new Date("2026-12-18T04:00:00Z"),
    }).returning();
    await attach("Lantern email.pdf", "email_message", email.id);
  });
  afterAll(async () => {
    await sql`rollback`;
    await sql.end();
  });

  async function found(person: keyof typeof people) {
    const groups = await searchProject({
      project, viewer: { id: people[person], role: person === "manager" ? "manager" : "member" } as never, query: "lantern", view: "all",
    });
    return groups.flatMap((group) => group.hits.map((hit) => `${hit.kind}: ${hit.title}`)).sort();
  }

  it("keeps email, invoices and private files from a project member", async () => {
    expect(await found("onProject")).toEqual(["chat: Lantern message", "file: Lantern chat.pdf", "file: Lantern open.pdf", "task: Lantern task"]);
  });

  it("keeps project chat and its files from people outside the project", async () => {
    expect(await found("outsider")).toEqual(["file: Lantern open.pdf", "task: Lantern task"]);
  });

  it("shows a manager email and invoices, and private files only from their own channels", async () => {
    const hits = await found("manager");
    expect(hits).toEqual(expect.arrayContaining([
      "email: Lantern email", "file: Lantern email.pdf", "file: Lantern secret.pdf", "invoice: Invoice Lantern-1",
    ]));
    expect(hits.join()).not.toContain("private message");
  });
});
