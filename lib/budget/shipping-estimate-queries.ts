import "server-only";

import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { printQuotes, printRuns } from "@/lib/db/schema";
import { estimatePrintPages, inToMm, type PrintEstimateInput } from "@/lib/print/estimate";
import { BUDGET_ESTIMATE_KIND, canUseAsBudgetEstimate, chooseBudgetPrintQuote } from "@/lib/print/estimate-policy";
import type { ShippingSpecs } from "./shipping-estimate";

type RunSpecs = Pick<typeof printRuns.$inferSelect,
  "quantityTarget" | "requestedQuantities" | "quotedTextPages" | "estimatedTextPages"
  | "trimWidthIn" | "trimHeightIn" | "languageExpansionFactor" | "textPaper" | "coverPaper" | "binding">;
type QuoteSpecs = Pick<typeof printQuotes.$inferSelect,
  "quantityCps" | "textPages" | "trimWidthMm" | "trimHeightMm" | "textSpec" | "coverSpec" | "binding">;
type TrimSettings = Pick<RunSpecs, "trimWidthIn" | "trimHeightIn">;

export async function getMainShippingPrintSource(projectId: string, executor: Pick<typeof db, "select"> = db) {
  const mainRuns = and(
    eq(printRuns.projectId, projectId),
    inArray(printRuns.kind, ["first_print", BUDGET_ESTIMATE_KIND]),
    ne(printRuns.status, "cancelled"),
  );
  const [runs, quotes] = await Promise.all([
    executor.select().from(printRuns).where(mainRuns).orderBy(asc(printRuns.createdAt)),
    executor.select({
      id: printQuotes.id,
      runId: printQuotes.runId,
      kind: printQuotes.kind,
      reviewStatus: printQuotes.reviewStatus,
      quantityCps: printQuotes.quantityCps,
      currency: printQuotes.currency,
      unitPrice: printQuotes.unitPrice,
      totalAmount: printQuotes.totalAmount,
      textPages: printQuotes.textPages,
      trimWidthMm: printQuotes.trimWidthMm,
      trimHeightMm: printQuotes.trimHeightMm,
      textSpec: printQuotes.textSpec,
      coverSpec: printQuotes.coverSpec,
      binding: printQuotes.binding,
      shippingEstimate: printQuotes.shippingEstimate,
    }).from(printQuotes).innerJoin(printRuns, eq(printRuns.id, printQuotes.runId)).where(and(
      mainRuns,
      eq(printQuotes.projectId, projectId),
      inArray(printQuotes.reviewStatus, ["accepted", "active", "estimated", "suggested"]),
    )).orderBy(desc(printQuotes.updatedAt)),
  ]);
  const quote = chooseBudgetPrintQuote(runs, quotes);
  const run = runs.find(row => row.id === quote?.runId)
    ?? runs.find(row => row.kind === "first_print")
    ?? runs.at(-1);
  const hasPlanningQuotes = runs.some(candidateRun =>
    quotes.some(candidate =>
      candidateRun.id === candidate.runId &&
      (candidateRun.kind === BUDGET_ESTIMATE_KIND || !quote || quote.reviewStatus === "estimated") &&
      canUseAsBudgetEstimate(candidateRun, candidate)
    )
  );
  return { quote, run, hasPlanningQuotes };
}

export function shippingSpecsFromPrint(
  settings: TrimSettings,
  basis: PrintEstimateInput,
  run?: RunSpecs | null,
  quote?: QuoteSpecs | null,
): ShippingSpecs {
  const asMm = (inches: string) => Number(inToMm(Number(inches)).toFixed(2));
  return {
    widthMm: Number(quote?.trimWidthMm) || asMm(run?.trimWidthIn ?? settings.trimWidthIn),
    heightMm: Number(quote?.trimHeightMm) || asMm(run?.trimHeightIn ?? settings.trimHeightIn),
    textPages: quote?.textPages || run?.quotedTextPages || run?.estimatedTextPages || estimatePrintPages({
      ...basis,
      languageExpansionFactor: run?.languageExpansionFactor ?? basis.languageExpansionFactor,
    }),
    copies: quote?.quantityCps || run?.quantityTarget || (run?.requestedQuantities?.length === 1 ? run.requestedQuantities[0] : 0),
    textPaper: (quote?.textSpec || run?.textPaper || "").slice(0, 300),
    coverPaper: (quote?.coverSpec || run?.coverPaper || "").slice(0, 300),
    binding: (quote?.binding || run?.binding || "").slice(0, 300),
  };
}
