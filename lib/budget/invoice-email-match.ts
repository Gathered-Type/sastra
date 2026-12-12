import "server-only";

import { createHash } from "node:crypto";

import { and, eq, gte, inArray, isNotNull, or } from "drizzle-orm";

import { db } from "@/lib/db";
import { emailMessages, fileAttachments, files, invoices } from "@/lib/db/schema";
import { logger } from "@/lib/logger";
import { getObjectBuffer } from "@/lib/r2";

import { finishInvoiceDelivery } from "./invoice-delivery";
import { invoiceEmailRecipients } from "./invoice-email-recipients";

function sha256(buffer: Buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * People sometimes send an invoice from their own email, for example as a
 * reply in the partner's original thread, and may rename the PDF. When the
 * captured email carries the exact invoice file (same bytes, any name), the
 * invoice is recorded as sent through that email. Unsent invoices are few,
 * and only same-size PDFs are downloaded and compared.
 */
export async function matchInvoicesSentByEmail(): Promise<number> {
  const unsent = await db
    .select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      createdAt: invoices.createdAt,
      fileId: invoices.renderedFileId,
      sourceFileId: invoices.sourceFileId,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.status, "issued"),
        or(isNotNull(invoices.renderedFileId), isNotNull(invoices.sourceFileId))
      )
    );
  if (!unsent.length) return 0;
  const fileIds = unsent.map((invoice) => (invoice.sourceFileId ?? invoice.fileId)!);
  const invoiceFiles = await db
    .select({ id: files.id, r2Key: files.r2Key, sizeBytes: files.sizeBytes })
    .from(files)
    .where(inArray(files.id, fileIds));
  const fileById = new Map(invoiceFiles.map((file) => [file.id, file]));

  let matched = 0;
  for (const invoice of unsent) {
    const file = fileById.get((invoice.sourceFileId ?? invoice.fileId)!);
    if (!file || file.sizeBytes <= 0) continue;
    const candidates = await db
      .select({
        messageId: emailMessages.id,
        threadId: emailMessages.threadId,
        toAddrs: emailMessages.toAddrs,
        ccAddrs: emailMessages.ccAddrs,
        subject: emailMessages.subject,
        sentAt: emailMessages.sentAt,
        createdAt: emailMessages.createdAt,
        attributedUserId: emailMessages.attributedUserId,
        r2Key: files.r2Key,
      })
      .from(fileAttachments)
      .innerJoin(files, eq(files.id, fileAttachments.fileId))
      .innerJoin(emailMessages, eq(emailMessages.id, fileAttachments.targetId))
      .where(
        and(
          eq(fileAttachments.targetType, "email_message"),
          eq(emailMessages.direction, "outbound"),
          eq(files.sizeBytes, file.sizeBytes),
          gte(emailMessages.createdAt, invoice.createdAt)
        )
      )
      .orderBy(emailMessages.createdAt)
      .limit(5);
    if (!candidates.length) continue;
    try {
      const expected = sha256(await getObjectBuffer(file.r2Key));
      for (const candidate of candidates) {
        if (sha256(await getObjectBuffer(candidate.r2Key)) !== expected) continue;
        const { to, cc } = invoiceEmailRecipients(candidate.toAddrs ?? [], candidate.ccAddrs ?? []);
        const sent = await finishInvoiceDelivery(
          {
            invoiceId: invoice.id,
            sentByUserId: candidate.attributedUserId,
            recipientEmail: to,
            ccEmails: cc,
            subject: candidate.subject?.trim() || `Invoice ${invoice.invoiceNumber}`,
            emailThreadId: candidate.threadId,
            emailMessageId: candidate.messageId,
            sentAt: candidate.sentAt ?? candidate.createdAt,
            channel: "found_in_email",
          },
          { from: "issued", actorId: candidate.attributedUserId, revalidate: false }
        );
        if (sent) {
          matched += 1;
          logger.info("invoice found in a sent email", { invoiceId: invoice.id });
        }
        break;
      }
    } catch (error) {
      // A missing file or storage error leaves the invoice unsent for the next run.
      logger.warn("could not compare an invoice with sent email", {
        invoiceId: invoice.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return matched;
}
