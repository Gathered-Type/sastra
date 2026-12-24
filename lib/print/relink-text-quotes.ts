import "server-only";

import { and, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import {
  emailThreadProjects,
  emailThreads,
  fileAttachments,
  printExtractionJobs,
  printPayments,
  printQuotes,
  printRuns,
  printThreadLinks,
  projects,
} from "@/lib/db/schema";
import type { ExtractionJobRow } from "./extraction-jobs";

/**
 * A manager can correct a thread's project after the text was extracted.
 * Move the original suggestions with their edits and provenance. Never move a
 * reviewed price, an invoice, or evidence belonging to another message.
 */
export async function relinkTextQuotes(
  job: ExtractionJobRow,
  run: { id: string; projectId: string },
  threadId: string,
  messageId: string,
) {
  if (
    job.kind !== "email_text" || !job.runId || job.projectId === run.projectId ||
    job.sourceThreadId !== threadId || job.sourceMessageId !== messageId
  ) return null;
  const oldRunId = job.runId;

  return db.transaction(async (tx) => {
    // The primary project alone is ambiguous for multi-project threads. The
    // explicit link can survive promotion even when the thread flag is false.
    const links = await tx.select({
      projectId: emailThreadProjects.projectId,
      manual: emailThreadProjects.linkedManually,
      contactId: printRuns.contactId,
    }).from(emailThreadProjects)
      .innerJoin(emailThreads, eq(emailThreads.id, emailThreadProjects.threadId))
      .innerJoin(printThreadLinks, eq(printThreadLinks.threadId, emailThreads.id))
      .innerJoin(printRuns, eq(printRuns.id, printThreadLinks.runId))
      .where(and(
        eq(emailThreads.id, threadId),
        eq(emailThreads.projectId, run.projectId),
        eq(printThreadLinks.projectId, run.projectId),
        eq(printRuns.projectId, run.projectId),
        eq(printRuns.id, run.id),
      )).limit(2).for("update");
    const [link] = links;
    if (links.length !== 1 || !link.manual || link.projectId !== run.projectId) return null;

    const [current] = await tx.select({ slug: projects.slug })
      .from(printExtractionJobs)
      .innerJoin(projects, eq(projects.id, printExtractionJobs.projectId))
      .where(and(
        eq(printExtractionJobs.id, job.id),
        eq(printExtractionJobs.runId, oldRunId),
        eq(printExtractionJobs.projectId, job.projectId),
        eq(printExtractionJobs.status, job.status),
        eq(printExtractionJobs.sourceThreadId, threadId),
        eq(printExtractionJobs.sourceMessageId, messageId),
      )).for("update", { of: printExtractionJobs });
    if (!current) return null;

    const target = alias(printQuotes, "target_quote");
    const moved = await tx.update(printQuotes)
      .set({ projectId: run.projectId, runId: run.id, updatedAt: new Date() })
      .where(and(
        eq(printQuotes.projectId, job.projectId),
        eq(printQuotes.runId, oldRunId),
        eq(printQuotes.sourceThreadId, threadId),
        eq(printQuotes.sourceMessageId, messageId),
        link.contactId ? or(isNull(printQuotes.contactId), eq(printQuotes.contactId, link.contactId)) : undefined,
        eq(printQuotes.kind, "quote"),
        eq(printQuotes.reviewStatus, "suggested"),
        inArray(printQuotes.extractionSource, ["ai", "regex", "regex_fallback"]),
        isNull(printQuotes.acceptedAt),
        isNull(printQuotes.shippingEstimate),
        isNull(printQuotes.invoiceNumber),
        notExists(tx.select({ id: printPayments.id }).from(printPayments)
          .where(eq(printPayments.quoteId, printQuotes.id))),
        notExists(tx.select({ id: fileAttachments.id }).from(fileAttachments)
          .where(and(eq(fileAttachments.targetType, "print_quote"), eq(fileAttachments.targetId, printQuotes.id)))),
        notExists(tx.select({ id: target.id }).from(target).where(and(
          eq(target.runId, run.id),
          eq(target.sourceThreadId, threadId),
          inArray(target.kind, ["quote", "invoice"]),
          sql`${target.quantityCps} is not distinct from ${printQuotes.quantityCps}`,
        ))),
      )).returning({ id: printQuotes.id });
    if (!moved.length) return null;

    await tx.update(printExtractionJobs).set({
      projectId: run.projectId,
      runId: run.id,
      quoteId: moved.find(row => row.id === job.quoteId)?.id ?? moved[0].id,
      updatedAt: new Date(),
    }).where(eq(printExtractionJobs.id, job.id));
    return { moved: moved.length, previousProjectSlug: current.slug };
  });
}
