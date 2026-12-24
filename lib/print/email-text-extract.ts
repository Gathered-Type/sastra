import "server-only";

import { and, eq, inArray, or, sql } from "drizzle-orm";

import { aiStructured } from "@/lib/ai/openrouter";
import { localDocumentGuidance } from "@/lib/document-learning/service";
import { db } from "@/lib/db";
import { printQuotes, printRuns } from "@/lib/db/schema";
import { currencyStatedIn, selfCheckFlags } from "@/lib/print/cross-check";
import {
  parsedTextQuotes,
  quoteExtractionText,
} from "@/lib/print/email-text-quote";
import { upsertEmailSuggestedQuote } from "@/lib/print/extract";
import { relinkTextQuotes } from "./relink-text-quotes";
import { suggestedQuoteValues } from "@/lib/print/suggested-quote-values";
import { reconcileTextQuotes } from "@/lib/print/text-quote-reconcile";
import {
  bumpJobAttempt,
  extractionErrorMessage,
  getOrCreateExtractionJob,
  markJobFailed,
  markJobSucceeded,
} from "@/lib/print/extraction-jobs";
import { normalizePrintQuoteExtract } from "@/lib/print/extract-schema";
import { readPrintEstimateNote, withQuoteSourceFlag, type PrintEstimateNote } from "@/lib/print/estimate-intake";
import type { ParsedPrinterQuote } from "@/lib/print/parser";
import { quoteRevisionKey } from "@/lib/print/quote-reconciliation";
import type { PrintExtractionSource, PrintReviewFlag } from "@/lib/print/review-flags";
import {
  PRINT_ESTIMATE_NOTE_JSON_SCHEMA,
  PRINT_ESTIMATE_NOTE_SYSTEM_PROMPT,
  PRINT_TEXT_QUOTE_JSON_SCHEMA,
  PRINT_TEXT_QUOTE_SYSTEM_PROMPT,
} from "@/lib/print/text-extract-schema";

function hasQuoteValues(parsed: ParsedPrinterQuote): boolean {
  return !!(
    parsed.invoiceNumber ||
    parsed.quantityCps ||
    parsed.unitPrice ||
    parsed.totalAmount ||
    parsed.depositAmount ||
    parsed.balanceAmount
  );
}

/** Ask the model to extract quote tiers from the email body. Throws on failure. */
async function aiExtractTextQuotes(
  bodyText: string,
  meta: { projectId: string; runId: string; actorUserId: string | null; includePlanning?: boolean }
): Promise<{ quotes: ParsedPrinterQuote[]; planning?: Partial<PrintEstimateNote> }> {
  const guidance = await localDocumentGuidance("print_quote", bodyText);
  const prompt = meta.includePlanning ? PRINT_ESTIMATE_NOTE_SYSTEM_PROMPT : PRINT_TEXT_QUOTE_SYSTEM_PROMPT;
  const schema = meta.includePlanning ? PRINT_ESTIMATE_NOTE_JSON_SCHEMA : PRINT_TEXT_QUOTE_JSON_SCHEMA;
  const raw = await aiStructured(
    "print_text_quote_extract",
    [
      { role: "system", content: prompt + guidance },
      { role: "user", content: bodyText.slice(0, 20_000) },
    ],
    { name: meta.includePlanning ? "print_estimate_note" : "print_text_quotes", schema },
    {
      metering: {
        scope: "workspace",
        feature: "print",
        operation: "extract_text_quote",
        taskKey: "print_text_quote_extract",
        actorUserId: meta.actorUserId,
        projectId: meta.projectId,
        entityType: "print_run",
        entityId: meta.runId,
      },
    }
  );
  const result = raw as { quotes?: unknown[]; planning?: Partial<PrintEstimateNote> };
  return {
    quotes: (Array.isArray(result.quotes) ? result.quotes : [])
      .map((item) => normalizePrintQuoteExtract(item))
      .filter(hasQuoteValues),
    planning: meta.includePlanning ? result.planning : undefined,
  };
}

type QuoteToInsert = {
  quote: ParsedPrinterQuote;
  flags: PrintReviewFlag[];
  source: PrintExtractionSource;
};

/**
 * Save suggested quotes, collapsing repeats within one extraction and updating
 * the active suggestion for a tier across later messages. Returns the count of
 * genuinely new rows plus the first affected quote id.
 */
async function insertQuotes(
  run: { id: string; projectId: string; contactId: string | null },
  quotes: QuoteToInsert[],
  meta: {
    sourceThreadId?: string | null;
    sourceMessageId?: string | null;
    actorUserId: string | null;
  }
): Promise<{ created: number; firstQuoteId: string | null }> {
  const seenKeys = new Set<string>();
  let sawUnkeyed = false;

  let created = 0;
  let firstQuoteId: string | null = null;
  for (const item of quotes) {
    const key = quoteRevisionKey(item.quote);
    if (key) {
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
    } else if (meta.sourceMessageId && sawUnkeyed) {
      continue; // one un-keyed quote per message is enough
    } else if (meta.sourceMessageId) {
      sawUnkeyed = true;
    }
    const saved = await upsertEmailSuggestedQuote(run, item.quote, meta.actorUserId, {
      sourceThreadId: meta.sourceThreadId,
      sourceMessageId: meta.sourceMessageId,
      reviewFlags: item.flags,
      extractionSource: item.source,
    });
    firstQuoteId ??= saved.id;
    if (saved.disposition === "created") created += 1;
  }
  return { created, firstQuoteId };
}

/** Read and cross-check tiers without saving a print run, quote, or budget. */
export async function extractTextQuoteSuggestions(input: {
  bodyText: string;
  projectId: string;
  runId: string;
  actorUserId: string | null;
  includePlanning?: boolean;
}): Promise<{ quotes: QuoteToInsert[]; usedAi: boolean; aiError: string | null; planning?: PrintEstimateNote }> {
  const sourceText = input.bodyText.trim();
  const regexQuotes = parsedTextQuotes(sourceText, { includeQuotedHistory: true });
  // Manual intake is an explicit AI request and can use formats the pattern
  // parser does not know. Automatic email extraction keeps its gate below.
  if (!sourceText) return { quotes: [], usedAi: false, aiError: null };
  const currencyStated = currencyStatedIn(sourceText);
  let aiQuotes: ParsedPrinterQuote[] | null = null;
  let aiPlanning: Partial<PrintEstimateNote> | undefined;
  let aiError: string | null = null;
  try {
    const extracted = await aiExtractTextQuotes(sourceText, {
      projectId: input.projectId,
      runId: input.runId,
      actorUserId: input.actorUserId,
      includePlanning: input.includePlanning,
    });
    aiQuotes = extracted.quotes;
    aiPlanning = extracted.planning;
  } catch (err) {
    aiError = extractionErrorMessage(err);
  }

  let toInsert: QuoteToInsert[];
  const usedAi = !!(aiQuotes && aiQuotes.length);
  if (usedAi) {
    // Reconcile the AI tiers against the deterministic regex tiers: backfill any
    // price the model dropped (a smushed "2.16per cpy") and re-add any tier it
    // omitted entirely, so a priced tier is never lost. Recoveries are flagged.
    toInsert = reconcileTextQuotes(aiQuotes!, regexQuotes, { currencyStated });
  } else {
    // AI failed or returned nothing → fall back to the pattern parser so a quote
    // we could read before is never lost. Flag it as AI-failed for review.
    toInsert = regexQuotes.map((quote) => ({
      quote,
      source: "regex_fallback" as const,
      flags: [
        {
          field: "_extraction",
          kind: "ai_failed" as const,
          note: aiError ?? "AI returned no quotes; used the pattern parser.",
        },
        ...selfCheckFlags(quote, { currencyStated }),
      ],
    }));
  }

  return {
    quotes: toInsert.map(item => ({ ...item, flags: withQuoteSourceFlag(item.flags, sourceText) })),
    usedAi, aiError,
    ...(input.includePlanning ? { planning: readPrintEstimateNote(sourceText, aiPlanning) } : {}),
  };
}

/**
 * Older releases let a different thread replace a suggestion on the same run.
 * Only fill absent, explicitly priced tiers. Never replay an old price over a
 * revision, a manager edit, or a review decision, even if two repairs race.
 */
async function restoreMissingTextTiers(
  run: { id: string; projectId: string; contactId: string | null },
  quotes: ParsedPrinterQuote[],
  sourceText: string,
  source: { sourceThreadId: string; sourceMessageId: string; actorUserId: string | null },
): Promise<{ created: number }> {
  const { sourceThreadId, sourceMessageId, actorUserId } = source;
  const priced = quotes.filter(
    (quote) => quote.kind === "quote" && quote.quantityCps && quote.unitPrice
  );
  if (!priced.length) return { created: 0 };

  const existing = await db
    .select({
      quantity: printQuotes.quantityCps,
      messageId: printQuotes.sourceMessageId,
      originalQuantity: sql<string | null>`${printQuotes.rawExtract}->>'quantityCps'`,
    })
    .from(printQuotes)
    .where(
      and(
        // A corrected project link leaves reviewed prices on the original run.
        // Those decisions still cover this message on subsequent retries.
        eq(printQuotes.sourceThreadId, sourceThreadId),
        or(
          eq(printQuotes.sourceMessageId, sourceMessageId),
          and(eq(printQuotes.runId, run.id), inArray(printQuotes.kind, ["quote", "invoice"]))
        )
      )
    );
  const covered = new Set(existing.map((row) => row.quantity));
  // A manager may have corrected the quantity since extraction.
  for (const row of existing) {
    if (row.messageId === sourceMessageId && row.originalQuantity) {
      covered.add(Number(row.originalQuantity));
    }
  }
  const missing = priced.filter((quote) => !covered.has(quote.quantityCps));
  if (!missing.length) return { created: 0 };

  const currencyStated = currencyStatedIn(sourceText);
  const values = missing.map((quote) =>
    suggestedQuoteValues(run, quote, actorUserId, {
      sourceThreadId,
      sourceMessageId,
      extractionSource: "regex",
      reviewFlags: withQuoteSourceFlag(
        [
          {
            field: "_extraction",
            kind: "regex_recovered",
            note: "Recovered this price from the original email. Check it before accepting.",
          },
          ...selfCheckFlags(quote, { currencyStated }),
        ],
        sourceText
      ),
    })
  );
  const inserted = await db
    .insert(printQuotes)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: printQuotes.id });
  return { created: inserted.length };
}

/**
 * AI-first extraction of printer quote tiers from an email body, cross-checked
 * against the regex parser. Runs only when the text is quote-like (the regex
 * parser found quote values) to control cost. On AI failure it falls back to the
 * regex-parsed quotes so nothing is lost — flagged so a manager knows. Everything
 * is inserted as `suggested`; nothing is auto-accepted.
 */
export async function runTextQuoteExtraction(input: {
  bodyText: string | null;
  includeQuotedHistory?: boolean;
  restoreMissingTiers?: boolean;
  projectId: string;
  runId: string;
  sourceThreadId?: string | null;
  sourceMessageId?: string | null;
  actorUserId: string | null;
}): Promise<{
  created: number;
  moved?: number;
  previousProjectSlug?: string;
  relinkBlocked?: boolean;
}> {
  const sourceText = quoteExtractionText(input.bodyText, {
    includeQuotedHistory: input.includeQuotedHistory,
  });
  const regexQuotes = parsedTextQuotes(sourceText, { includeQuotedHistory: true });
  // Gate: only spend an AI call when the text already looks like a printer quote.
  if (!regexQuotes.length || !sourceText) return { created: 0 };

  const [run] = await db
    .select({
      id: printRuns.id,
      projectId: printRuns.projectId,
      contactId: printRuns.contactId,
    })
    .from(printRuns)
    .where(eq(printRuns.id, input.runId))
    .limit(1);
  if (!run) return { created: 0 };

  // Durable job only when tied to a source message (email ingest / reprocess).
  let jobId: string | null = null;
  if (input.sourceMessageId) {
    const { job, isNew } = await getOrCreateExtractionJob({
      projectId: run.projectId,
      runId: run.id,
      kind: "email_text",
      sourceThreadId: input.sourceThreadId,
      sourceMessageId: input.sourceMessageId,
    });
    const changedProject = job.runId !== run.id && job.projectId !== run.projectId;
    if (!isNew && (job.status === "succeeded" || changedProject)) {
      if (!input.restoreMissingTiers || !input.sourceThreadId) return { created: 0 };
      // A different run on the same project may be a reprint.
      if (!changedProject && job.runId !== run.id) return { created: 0 };

      let transfer = null;
      if (changedProject) {
        // Only a manager reprocessing a corrected link can move pending prices.
        if (!input.actorUserId) return { created: 0 };
        if (job.status !== "pending") {
          transfer = await relinkTextQuotes(job, run, input.sourceThreadId, input.sourceMessageId);
        }
        if (!transfer) return { created: 0, relinkBlocked: true };
      }
      const restored = await restoreMissingTextTiers(run, regexQuotes, sourceText, {
        sourceThreadId: input.sourceThreadId,
        sourceMessageId: input.sourceMessageId,
        actorUserId: input.actorUserId,
      });
      return { ...restored, ...transfer };
    }
    jobId = job.id;
    await bumpJobAttempt(jobId);
  }

  const { quotes: toInsert, usedAi, aiError } = await extractTextQuoteSuggestions({
    bodyText: sourceText,
    projectId: run.projectId,
    runId: run.id,
    actorUserId: input.actorUserId,
  });

  const { created, firstQuoteId } = await insertQuotes(run, toInsert, {
    sourceThreadId: input.sourceThreadId,
    sourceMessageId: input.sourceMessageId,
    actorUserId: input.actorUserId,
  });

  if (jobId) {
    if (usedAi) await markJobSucceeded(jobId, firstQuoteId);
    else await markJobFailed(jobId, aiError ?? "AI returned no quotes.");
  }
  return { created };
}
