import { describe, expect, it } from "vitest";
import { deriveEmailSearchRow } from "./search-index";

const message = {
  id: "synthetic-message",
  subject: "Re: Print run",
  bodyText: null,
  bodyHtml: null,
  forwarderNote: null,
};

describe("email search row derivation", () => {
  it("keeps quote-only changes out of the embedding inputs and skips courtesy replies", () => {
    const first = deriveEmailSearchRow({ ...message, bodyText: "Thanks!\n\n> Budget is $500." });
    const second = deriveEmailSearchRow({ ...message, bodyText: "Thanks!\n\n> Budget is $600." });

    expect(first).toMatchObject({
      authoredText: "Thanks!",
      historyText: "> Budget is $500.",
      historyKind: "quoted",
      embeddingStatus: "skipped",
    });
    expect(second.historyText).toBe("> Budget is $600.");
    expect(second.contentHash).toBe(first.contentHash);

    const approval = deriveEmailSearchRow({ ...message, bodyText: "Approved.\n\n> Budget is $500." });
    expect(approval.embeddingStatus).toBe("pending");
    expect(approval.contentHash).not.toBe(first.contentHash);
  });

  it("retains forwarded evidence separately from the forwarder's note", () => {
    const row = deriveEmailSearchRow({
      ...message,
      subject: "Fwd: Print run",
      bodyText: "Please check the new price. The price is $600.",
      bodyHtml: '<div>Please check the new price.</div><div class="gmail_quote">The price is $600.</div>',
    });

    expect(row).toMatchObject({
      authoredText: "Please check the new price.",
      historyText: "The price is $600.",
      historyKind: "forwarded",
      embeddingStatus: "pending",
    });
  });

  it("preserves ambiguous legacy forwards without attributing their bodies to the forwarder", () => {
    const row = deriveEmailSearchRow({
      ...message,
      subject: "Fwd: Print run",
      bodyText: "The price is $600.",
    });
    expect(row).toMatchObject({
      authoredText: "",
      historyText: "The price is $600.",
      historyKind: "forwarded",
      embeddingStatus: "skipped",
    });
  });
});

// Run against an empty, migrated disposable database by setting this URL.
const integrationUrl = process.env.EMAIL_SEARCH_TEST_DATABASE_URL;
it.skipIf(!integrationUrl)("backfills in batches, preserves vectors on quote edits, and resets them on authored edits", async () => {
  const { db } = await import("@/lib/db");
  const { emailMessages, emailSearch, emailThreads } = await import("@/lib/db/schema");
  const { eq, sql } = await import("drizzle-orm");
  const { indexEmailMessages } = await import("./search-index");

  // The worker scans all source mail. Require an isolated database.
  expect(process.env.DATABASE_URL).toBe(integrationUrl);
  expect(await db.select({ id: emailMessages.id }).from(emailMessages).limit(1)).toEqual([]);
  const [thread] = await db.insert(emailThreads).values({
    gmailThreadId: "synthetic-search-index-thread",
    mailbox: "synthetic@example.test",
  }).returning({ id: emailThreads.id });

  try {
    const [older, newer] = await db.insert(emailMessages).values([
      {
        threadId: thread.id, gmailMessageId: "older", direction: "inbound",
        sentAt: new Date("2025-01-01T00:00:00Z"), subject: "Print run",
        bodyText: "Use the larger paper size.",
      },
      {
        threadId: thread.id, gmailMessageId: "newer", direction: "inbound",
        sentAt: new Date("2025-02-01T00:00:00Z"), subject: "Print run",
        bodyText: "Approved.\n\n> Price $500.",
      },
    ]).returning({ id: emailMessages.id });

    expect(await indexEmailMessages(1)).toBe(1);
    expect(await db.select({ id: emailSearch.messageId }).from(emailSearch)).toEqual([{ id: newer.id }]);
    expect(await indexEmailMessages(1)).toBe(1);
    expect(await indexEmailMessages()).toBe(0);

    const match = await db.select({ id: emailSearch.messageId }).from(emailSearch)
      .where(sql`to_tsvector('simple', ${emailSearch.subject} || ' ' || ${emailSearch.authoredText}) @@ plainto_tsquery('simple', 'larger paper')`);
    expect(match).toEqual([{ id: older.id }]);

    const vector = Array.from({ length: 1024 }, () => 1);
    await db.update(emailSearch).set({
      embedding: vector, embeddingModel: "synthetic", embeddingStatus: "ready", embeddingAttempts: 1,
    }).where(eq(emailSearch.messageId, newer.id));
    await db.update(emailMessages).set({ bodyText: "Approved.\n\n> Price $600." })
      .where(eq(emailMessages.id, newer.id));
    expect(await indexEmailMessages()).toBe(1);
    const [quoteEdited] = await db.select().from(emailSearch).where(eq(emailSearch.messageId, newer.id));
    expect(quoteEdited).toMatchObject({
      embedding: vector, embeddingStatus: "ready", embeddingAttempts: 1, historyText: "> Price $600.",
    });

    await db.update(emailMessages).set({ bodyText: "Approval withdrawn." })
      .where(eq(emailMessages.id, newer.id));
    expect(await indexEmailMessages()).toBe(1);
    const [authoredEdited] = await db.select().from(emailSearch).where(eq(emailSearch.messageId, newer.id));
    expect(authoredEdited).toMatchObject({
      embedding: null, embeddingModel: null, embeddingStatus: "pending", embeddingAttempts: 0,
    });

    await db.delete(emailMessages).where(eq(emailMessages.id, newer.id));
    expect(await db.select().from(emailSearch).where(eq(emailSearch.messageId, newer.id))).toEqual([]);
  } finally {
    await db.delete(emailThreads).where(eq(emailThreads.id, thread.id));
  }
});
