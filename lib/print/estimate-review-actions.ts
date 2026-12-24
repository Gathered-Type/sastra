"use server";

import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { budgetItems, printQuotes, printRuns, projects } from "@/lib/db/schema";
import { syncBudgetApprovalState } from "@/lib/budget/approval-service";
import { syncPrintEstimateToBudget, syncWorkingShipping } from "./budget-sync";
import {
  BUDGET_ESTIMATE_KIND,
  BUDGET_ESTIMATE_SOURCE_RUN_KINDS,
  canUseAsBudgetEstimate,
} from "./estimate-policy";
import { quoteThreadCondition } from "./suggested-quote-values";
import { getPrintQuoteTotal } from "./quote-economics";
import { logActivity } from "@/lib/activity/log";
import { seedDefaultBudget } from "@/lib/budget/actions";
import { getOrCreateBudgetSettings } from "@/lib/budget/queries";
import { getMainShippingPrintSource, shippingSpecsFromPrint } from "@/lib/budget/shipping-estimate-queries";
import { shippingRatesFromWorkspace } from "@/lib/budget/shipping-estimate";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { isBookProjectKind } from "@/lib/projects/print-funding";
import { getBudgetPageBasis } from "./queries";
import { quoteShippingDraftSchema, quoteShippingPreview, shippingForQuote, type QuoteShippingDraft } from "./quote-shipping";

/**
 * Where a quote goes when it stops being the budget estimate. A print-run quote
 * returns to review; "active" would count as a reviewed price and take over the
 * budget. If a newer suggestion now holds its tier, that revision replaced it.
 */
async function releasedEstimateStatus(
  executor: Pick<typeof db, "select">,
  quote: Pick<
    typeof printQuotes.$inferSelect,
    "id" | "runId" | "quantityCps" | "sourceThreadId"
  >,
  runKind: string | undefined,
): Promise<"active" | "suggested" | "rejected"> {
  if (runKind === BUDGET_ESTIMATE_KIND) return "active";
  if (quote.quantityCps == null) return "suggested";
  const peers = await executor
    .select({ id: printQuotes.id, kind: printQuotes.kind })
    .from(printQuotes)
    .where(
      and(
        eq(printQuotes.runId, quote.runId),
        eq(printQuotes.reviewStatus, "suggested"),
        quoteThreadCondition(quote.sourceThreadId),
        eq(printQuotes.quantityCps, quote.quantityCps),
      ),
    );
  // Mirrors print_quotes_suggested_tier_uq: quote and invoice share one slot.
  const slotTaken = peers.some(
    (peer) =>
      peer.id !== quote.id && ["quote", "invoice"].includes(peer.kind),
  );
  return slotTaken ? "rejected" : "suggested";
}

async function recordEstimateChange(input: {
  actorId: string;
  projectId: string;
  quoteId: string;
  summary: string;
  refreshShipping?: boolean | "alreadyApplied";
}) {
  if (input.refreshShipping === "alreadyApplied") await syncBudgetApprovalState(input.projectId);
  else if (input.refreshShipping) await syncPrintEstimateToBudget(input.projectId, input.quoteId);
  else await syncPrintEstimateToBudget(input.projectId);
  await logActivity({
    actorId: input.actorId,
    projectId: input.projectId,
    entityType: "print",
    entityId: input.quoteId,
    action: "quote",
    summary: input.summary,
  });
  const [project] = await db
    .select({ slug: projects.slug })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .limit(1);
  if (project) {
    revalidatePath(`/projects/${project.slug}/budget`);
    revalidatePath(`/projects/${project.slug}/print`);
  }
}

async function reviewTierShipping(
  quote: typeof printQuotes.$inferSelect,
  run: typeof printRuns.$inferSelect,
  input: QuoteShippingDraft,
) {
  const [workspace, basis] = await Promise.all([
    getWorkspaceSettings(),
    getBudgetPageBasis(quote.projectId),
  ]);
  const specs = shippingSpecsFromPrint(run, { ...basis, languageExpansionFactor: run.languageExpansionFactor }, run, quote);
  const preview = quoteShippingPreview(input, specs, quote.currency, shippingRatesFromWorkspace(workspace));
  return preview && preview.amountCents === input.expectedCents ? preview : null;
}

/** Save the shipping for one quantity without selecting it for the working budget. */
export async function savePrintEstimateShipping(
  quoteId: string,
  input: { quantityCps: number; currency: string; shipping: QuoteShippingDraft },
  missingOnly?: { projectId: string; printingCents: number; handlingCents: number },
): Promise<{ error?: string }> {
  const { user } = await requireRole("manager");
  const [quote] = await db.select().from(printQuotes).where(eq(printQuotes.id, quoteId)).limit(1);
  const draft = quoteShippingDraftSchema.safeParse(input.shipping);
  if (!quote || !draft.success) return { error: "Review the shipping details and try again." };
  const result = await db.transaction(async tx => {
    const [project] = await tx.select({ kind: projects.kind }).from(projects).where(eq(projects.id, quote.projectId)).for("update");
    if (!project || !isBookProjectKind(project.kind)) return { error: "Shipping estimates are available for book projects." };
    const [current] = await tx.select().from(printQuotes).where(eq(printQuotes.id, quoteId)).limit(1);
    if (!current || current.quantityCps !== input.quantityCps || current.currency !== input.currency) {
      return { error: "The printer quantity or currency changed. Refresh and review shipping again." };
    }
    const [run] = await tx.select().from(printRuns).where(eq(printRuns.id, current.runId)).limit(1);
    if (!run || !canUseAsBudgetEstimate(run, current) || current.reviewStatus === "rejected") {
      return { error: "This printer estimate is no longer available." };
    }
    const shippingEstimate = await reviewTierShipping(current, run, draft.data);
    if (!shippingEstimate) return { error: "Shipping details changed. Refresh and review the amount again." };
    if (missingOnly) {
      const source = await getMainShippingPrintSource(current.projectId, tx);
      const [existing] = await tx.select({ id: budgetItems.id }).from(budgetItems).where(and(
        eq(budgetItems.projectId, current.projectId), eq(budgetItems.category, "shipping_handling"),
        isNull(budgetItems.printRunId),
      )).limit(1);
      if (existing || current.shippingEstimate || source.quote?.id !== current.id ||
        current.reviewStatus !== "estimated" || current.projectId !== missingOnly.projectId ||
        Math.round((getPrintQuoteTotal(current)?.totalCost ?? 0) * 100) !== missingOnly.printingCents ||
        shippingEstimate.handlingCents !== missingOnly.handlingCents) {
        return { error: "The selected quote or shipping changed. Review the current estimate again." };
      }
    }
    await tx.update(printQuotes).set({ shippingEstimate }).where(eq(printQuotes.id, quoteId));
    // Keep the missing-line check and insert under the same project lock as manual
    // shipping edits. An assistant approval never authorizes replacing a manual line.
    if (missingOnly) await syncWorkingShipping(current.projectId, { ...current, shippingEstimate }, tx);
    return {};
  });
  if (result.error) return result;
  await recordEstimateChange({ actorId: user.id, projectId: quote.projectId, quoteId, refreshShipping: missingOnly ? "alreadyApplied" : true, summary: "Reviewed shipping for a printer quantity" });
  return {};
}

/** Review confirms an estimate only: no order, payable, or production specs. */
export async function selectPrintEstimateQuote(
  quoteId: string,
  input?: {
    quantityCps: number;
    totalAmount: number;
    currency: string;
    shipping?: QuoteShippingDraft;
  },
): Promise<{ error?: string }> {
  const { user } = await requireRole("manager");
  const edits = input
    ? z
        .object({
          quantityCps: z.number().int().positive().max(2_147_483_647),
          totalAmount: z.number().positive().max(999999999999),
          currency: z.string().regex(/^[A-Z]{3}$/),
          shipping: quoteShippingDraftSchema.optional(),
        })
        .safeParse(input)
    : null;
  if (edits && !edits.success) return { error: "Review the quote and shipping details first." };
  const reviewed = edits?.data;
  const result = await db.transaction(async (tx) => {
    const [source] = await tx
      .select({ projectId: printQuotes.projectId })
      .from(printQuotes)
      .where(eq(printQuotes.id, quoteId))
      .limit(1);
    if (!source) return { error: "Quote not found." };
    // Serialize choices across all requests for this project.
    const [project] = await tx
      .select({ kind: projects.kind })
      .from(projects)
      .where(eq(projects.id, source.projectId))
      .for("update");
    if (reviewed?.shipping && (!project || !isBookProjectKind(project.kind))) {
      return { error: "Shipping estimates are available for book projects." };
    }
    const [quote] = await tx.select().from(printQuotes).where(eq(printQuotes.id, quoteId)).limit(1);
    if (!quote || quote.reviewStatus === "rejected") return { error: "This printer estimate is no longer available." };
    const [run] = await tx
      .select()
      .from(printRuns)
      .where(eq(printRuns.id, quote.runId))
      .limit(1);
    if (!run || !canUseAsBudgetEstimate(run, quote))
      return { error: "This quote cannot be used as a budget estimate." };
    const settings = await getOrCreateBudgetSettings(quote.projectId, tx);
    if ((reviewed?.currency ?? quote.currency) !== settings.currency)
      return {
        error: `Use the budget currency (${settings.currency}). Convert and review the estimate total before selecting it; Sastra does not convert currencies.`,
      };
    if (!getPrintQuoteTotal(reviewed ? { ...quote, ...reviewed } : quote))
      return {
        error:
          "Review and enter a positive quote total or per-copy price first.",
      };
    const tier = {
      ...quote,
      quantityCps: reviewed?.quantityCps ?? quote.quantityCps,
      currency: reviewed?.currency ?? quote.currency,
    };
    const shippingEstimate = reviewed?.shipping ? await reviewTierShipping(tier, run, reviewed.shipping) : shippingForQuote(tier);
    if (reviewed?.shipping && !shippingEstimate) return { error: "Shipping details changed. Refresh and review the amount again." };
    const runs = await tx
      .select({ id: printRuns.id, kind: printRuns.kind })
      .from(printRuns)
      .where(
        and(
          eq(printRuns.projectId, quote.projectId),
          inArray(printRuns.kind, BUDGET_ESTIMATE_SOURCE_RUN_KINDS),
        ),
      );
    const previous = await tx
      .select({
        id: printQuotes.id,
        runId: printQuotes.runId,
        sourceThreadId: printQuotes.sourceThreadId,
        quantityCps: printQuotes.quantityCps,
      })
      .from(printQuotes)
      .where(
        and(
          inArray(
            printQuotes.runId,
            runs.map((r) => r.id),
          ),
          eq(printQuotes.reviewStatus, "estimated"),
          ne(printQuotes.id, quoteId),
        ),
      );
    for (const prior of previous) {
      const reviewStatus = await releasedEstimateStatus(
        tx,
        prior,
        runs.find((r) => r.id === prior.runId)?.kind,
      );
      await tx
        .update(printQuotes)
        .set({ reviewStatus, updatedAt: new Date() })
        .where(eq(printQuotes.id, prior.id));
    }
    await tx
      .update(printQuotes)
      .set({
        ...(reviewed
          ? {
              quantityCps: reviewed.quantityCps,
              totalAmount: reviewed.totalAmount.toFixed(2),
              currency: reviewed.currency,
              ...(reviewed.shipping || quote.shippingEstimate ? { shippingEstimate } : {}),
            }
          : {}),
        reviewStatus: "estimated",
        acceptedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(printQuotes.id, quoteId));
    return { projectId: quote.projectId, refreshShipping: Boolean(shippingEstimate) };
  });
  if ("error" in result) return result;
  await seedDefaultBudget(result.projectId);
  await recordEstimateChange({
    actorId: user.id,
    projectId: result.projectId,
    quoteId,
    refreshShipping: result.refreshShipping,
    summary: "Selected printer quote for budget estimate only",
  });
  return {};
}

/**
 * Stop using a print-run quote for the budget. The quote stays on the run for
 * review; rejecting it here would also discard it from the Print tab.
 */
export async function stopUsingPrintEstimateQuote(
  quoteId: string,
): Promise<{ error?: string }> {
  const { user } = await requireRole("manager");
  const result = await db.transaction(async (tx) => {
    const [quote] = await tx
      .select()
      .from(printQuotes)
      .where(eq(printQuotes.id, quoteId))
      .limit(1);
    if (!quote) return { error: "Quote not found." };
    await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, quote.projectId))
      .for("update");
    const [run] = await tx
      .select({ kind: printRuns.kind })
      .from(printRuns)
      .where(eq(printRuns.id, quote.runId))
      .limit(1);
    if (quote.reviewStatus !== "estimated" || run?.kind !== "first_print")
      return { error: "This quote is not the selected budget estimate." };
    const reviewStatus = await releasedEstimateStatus(tx, quote, run.kind);
    await tx
      .update(printQuotes)
      .set({ reviewStatus, updatedAt: new Date() })
      .where(eq(printQuotes.id, quoteId));
    return { projectId: quote.projectId };
  });
  if ("error" in result) return result;
  await recordEstimateChange({
    actorId: user.id,
    projectId: result.projectId,
    quoteId,
    summary: "Stopped using printer quote for budget estimate",
  });
  return {};
}
