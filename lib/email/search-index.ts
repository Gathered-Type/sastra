import "server-only";

import { createHash } from "node:crypto";
import { inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailMessages, emailSearch } from "@/lib/db/schema";
import { isCourtesyReply } from "./automatic-review";
import { segmentEmailBody } from "./body-segments";

const MAX_BATCH_SIZE = 100;
// If parsing rules change, a migration can mark the source rows dirty again.
const PARSER_VERSION = 1;

function boundText(text: string, limit: number): string {
  return text.replace(/\0/g, "").replace(/\r\n?/g, "\n")
    .trim().slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
}

export function deriveEmailSearchRow(message: {
  id: string;
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  forwarderNote: string | null;
}) {
  const subject = boundText(message.subject ?? "", 1000);
  const plain = segmentEmailBody({
    subject,
    text: message.bodyText?.trim() || null,
    html: message.bodyHtml,
  });
  // Some clients include the earlier message without quote markers in the
  // plain alternative but mark it explicitly in HTML.
  const rich = message.bodyHtml && !plain.historyKind
    ? segmentEmailBody({ subject, html: message.bodyHtml }) : null;
  const segments = rich?.historyKind ? rich : plain;
  const forwarded = segments.isForwarded || message.forwarderNote !== null;
  // A legacy forward without a recognized boundary has ambiguous authorship.
  // Keep its body as history and index only an explicit note as authored text.
  const unseparatedForward = forwarded && !segments.historyText;
  const authoredText = boundText(
    message.forwarderNote ?? (unseparatedForward ? "" : segments.visibleText),
    12000,
  );
  const historyText = boundText(
    segments.historyText ?? (unseparatedForward ? segments.visibleText : ""),
    12000,
  );
  const historyKind = historyText ? (forwarded ? "forwarded" : segments.historyKind) : null;
  const embeddingStatus = !/[\p{L}\p{N}]/u.test(authoredText) ||
    isCourtesyReply("Re:", authoredText) ||
    /^(?:ok(?:ay)?|ack(?:nowledged)?)[.!\s]*$/i.test(authoredText)
    ? "skipped" as const
    : "pending" as const;

  // Hash the embedding inputs only, so quote edits preserve vectors and retries.
  const contentHash = createHash("sha256")
    .update(JSON.stringify([PARSER_VERSION, subject, authoredText]))
    .digest("hex");

  return { messageId: message.id, subject, authoredText, historyText, historyKind, contentHash, embeddingStatus };
}

/** Refresh a bounded batch of derived rows. The embedding worker is separate. */
export async function indexEmailMessages(limit = MAX_BATCH_SIZE): Promise<number> {
  if (!Number.isFinite(limit) || limit < 1) return 0;

  return db.transaction(async (tx) => {
    const messages = await tx.select({
      id: emailMessages.id,
      subject: emailMessages.subject,
      bodyText: emailMessages.bodyText,
      bodyHtml: emailMessages.bodyHtml,
      forwarderNote: emailMessages.forwarderNote,
    }).from(emailMessages)
      .where(sql`${emailMessages.searchIndexDirty}`)
      .orderBy(sql`coalesce(${emailMessages.sentAt}, ${emailMessages.createdAt}) desc`, emailMessages.id)
      .limit(Math.min(Math.floor(limit), MAX_BATCH_SIZE))
      .for("update", { skipLocked: true });

    if (messages.length === 0) return 0;

    const contentChanged = sql`${emailSearch.contentHash} <> excluded.content_hash`;
    await tx.insert(emailSearch).values(messages.map(deriveEmailSearchRow))
      .onConflictDoUpdate({
        target: emailSearch.messageId,
        set: {
          subject: sql`excluded.subject`,
          authoredText: sql`excluded.authored_text`,
          historyText: sql`excluded.history_text`,
          historyKind: sql`excluded.history_kind`,
          contentHash: sql`excluded.content_hash`,
          embedding: sql`case when ${contentChanged} then null else ${emailSearch.embedding} end`,
          embeddingModel: sql`case when ${contentChanged} then null else ${emailSearch.embeddingModel} end`,
          embeddingStatus: sql`case when ${contentChanged} then excluded.embedding_status else ${emailSearch.embeddingStatus} end`,
          embeddingAttempts: sql`case when ${contentChanged} then 0 else ${emailSearch.embeddingAttempts} end`,
          nextEmbeddingAttemptAt: sql`case when ${contentChanged} then null else ${emailSearch.nextEmbeddingAttemptAt} end`,
        },
      });

    await tx.update(emailMessages).set({ searchIndexDirty: false })
      .where(inArray(emailMessages.id, messages.map(({ id }) => id)));
    return messages.length;
  });
}
