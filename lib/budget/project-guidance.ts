import { committedFundingTotal, sumAmountCents } from "./compute";
import { assignedLineCents, publicLineCents, type PartnerQuotationDTO } from "./partner-quotations";
import type { PartnerQuoteLine } from "./partner-line-state";
import type { PartnerQuotePresentation } from "./presentation-input";
import { partnerBaseItems, partnerFeeCents, partnerFeeSchedule, partnerPerCopySubtotalCents, partnerQuotePrices } from "./print-options";
import { readPrintChoice } from "@/lib/proposals/print-choice";
import type { ProjectFundingOverview } from "@/lib/projects/funding-overview";

type Proposal = { status: string; chosenPrintChoice?: unknown; partnerQuotationId?: string | null };
type Cost = PartnerQuoteLine & { category: string };

export function hasOwnCosts(items: { category: string }[]) {
  return items.some(item => item.category !== "print_ship" && item.category !== "shipping_handling");
}

/** Overview and Budget must use the same price, including a partner's accepted print quantity. */
export function projectPrice(items: PartnerQuoteLine[], presentation: PartnerQuotePresentation | null, proposals: Proposal[]) {
  const options = presentation?.mode === "itemized" ? presentation.printOptions ?? [] : [];
  const fee = partnerFeeSchedule(items, presentation);
  const prices = partnerQuotePrices(items, options, fee);
  const chosen = proposals.flatMap(proposal => {
    const choice = readPrintChoice(proposal.chosenPrintChoice);
    return choice && proposal.status === "accepted" ? [choice] : [];
  });
  const chosenProjectOption = new Set(chosen.map(choice => choice.quantity)).size === 1
    ? options.find(option => option.sourceQuoteId === chosen[0].sourceQuoteId) ??
      options.find(option => option.quantity === chosen[0].quantity) ?? null
    : null;
  const subtotal = prices.baseCents + (chosenProjectOption?.partnerAmountCents ?? 0);
  const targetCents = !presentation ? sumAmountCents(items)
    : presentation.mode === "per_copy" ? partnerPerCopySubtotalCents(presentation) + (fee?.base.feeCents ?? 0)
    : chosenProjectOption ? subtotal + partnerFeeCents(fee, subtotal, chosenProjectOption.sourceQuoteId)
    : prices.minimumCents;
  return { targetCents, chosenProjectOption, projectPrintBaseCents: prices.baseCents, projectPrintOptions: options };
}

/** A paid installment already counts in its promise. A saved request never counts as funding. */
export function fundingGap(funding: ProjectFundingOverview, targetCents: number) {
  const [balance] = funding.balances;
  if (funding.balances.length !== 1 || balance.needsReview) return null;
  const promised = balance.promisedCents;
  const committed = committedFundingTotal(
    promised + balance.unlinkedAssignedCents, promised,
    Math.max(0, balance.receivedCents + balance.outstandingCents - promised) + balance.seriesCents,
  );
  return Math.max(0, targetCents - committed);
}

type Action = { label: string; hash: string; gapCents?: number };

export function budgetActions({ items, presentation, proposals, quotes, funding }: {
  items: Cost[];
  presentation: PartnerQuotePresentation | null;
  proposals: Proposal[];
  quotes: Pick<PartnerQuotationDTO, "id" | "lines" | "printOptions">[];
  funding: ProjectFundingOverview;
}): Action[] {
  if (!hasOwnCosts(items)) return [{ label: "Create budget", hash: "budget-setup" }];
  const edit = { label: "Update budget", hash: "update-budget" };
  const { targetCents, projectPrintOptions } = projectPrice(items, presentation, proposals);
  const gap = fundingGap(funding, targetCents);
  if (!gap) return [edit];
  if (proposals.some(p => p.status === "accepted") && !funding.sources.length && !funding.receipts.length && !funding.balances[0].unlinkedAssignedCents) {
    return [{ label: "Review partner answers", hash: "funding-path" }, edit];
  }
  const available = partnerBaseItems(items, projectPrintOptions).some(item =>
    item.partnerVisible && publicLineCents(item) > assignedLineCents(quotes, item.id)
  ) || projectPrintOptions.some(option => option.partnerAmountCents > quotes.reduce((sum, quote) =>
    sum + (quote.printOptions?.find(saved => saved.sourceQuoteId === option.sourceQuoteId)?.partnerAmountCents ?? 0), 0));
  const draft = quotes.find(quote => !proposals.some(proposal => proposal.partnerQuotationId === quote.id));
  if (draft) return [{ label: "Continue proposal", hash: `proposal-${draft.id}` }, edit];
  // A whole-project request doesn't reserve line shares. Check its answer before asking twice.
  if (proposals.some(p => !p.partnerQuotationId && p.status === "sent") || (!available && (quotes.length || proposals.length))) {
    return [{ label: "Review proposals", hash: "partner-proposals" }, edit];
  }
  if (!available) return [{ label: "Check partner prices", hash: "partner-quote" }, edit];
  return [{ label: proposals.length || quotes.length ? "Create another proposal" : "Create proposal", hash: "new-proposal", gapCents: gap }, edit];
}

export function printerAction(runs: { id: string; kind: string; status: string; review: string | null }[], priced: boolean): Action | null {
  if (priced || runs.some(run => run.review === "accepted" || run.review === "estimated")) return null;
  const current = runs.find(run => run.review && run.review !== "rejected");
  if (current) return { label: "Review printer quotes", hash: "print-budget-estimate" };
  const production = runs.find(run => run.kind === "first_print");
  if (production) {
    if (production.status === "completed") return null;
    return { label: "Check print run", hash: `print-run-${production.id}-details` };
  }
  if (runs.some(run => !run.review)) return { label: "Check printer request", hash: "printer-requests" };
  return { label: "Get printer quote", hash: "request-printer-quote" };
}
