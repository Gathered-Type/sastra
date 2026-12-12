import { z } from "zod";
import { grossTargetCents, partnerQuoteTotalCents, sumAmountCents, uncoveredAdministrationFeeCents } from "./compute";
import { applyPartnerRates, type PartnerQuoteLine } from "./partner-line-state";
import type { PartnerQuotePresentation } from "./presentation-input";

export const partnerPrintOptionSchema = z.object({
  sourceQuoteId: z.uuid(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  quantity: z.number().int().positive().max(2_147_483_647),
  printingCostCents: z.number().int().positive().max(999_999_999_999),
  shippingCostCents: z.number().int().nonnegative().max(999_999_999_999).optional(),
  partnerAmountCents: z.number().int().nonnegative().max(999_999_999_999),
  label: z.string().trim().min(1).max(200),
});

/** Reviewed snapshots: later printer edits must not silently change a partner quote. */
export type PartnerPrintOption = z.infer<typeof partnerPrintOptionSchema>;
export type PartnerPrintCandidate = {
  sourceQuoteId: string;
  quantity: number;
  printingCostCents: number;
  shippingCostCents?: number;
  currency: string;
  printer: string;
  specifications: string;
  sourceThreadId: string | null;
};

export function printOptionCostCents(option: Pick<PartnerPrintOption, "printingCostCents" | "shippingCostCents">) {
  return option.printingCostCents + (option.shippingCostCents ?? 0);
}

/** Cover each complete project independently after the donation fee is retained. */
export function fundPartnerPrintOptions(options: PartnerPrintOption[], baseCents: number, internalBaseCents: number, deductionBps: number): PartnerPrintOption[] {
  return options.map((option) => ({
    ...option,
    partnerAmountCents: Math.max(0, grossTargetCents(internalBaseCents + printOptionCostCents(option), deductionBps) - baseCents),
  }));
}

/**
 * Reprice every quantity against the shared lines as they will be after `rates`
 * are applied. Pricing against the old shared subtotal would charge the fee
 * twice when the shared rates go up, or leave a quantity short when they go down.
 */
export function fundPartnerPrintOptionsForRates<T extends PartnerQuoteLine>(items: T[], options: PartnerPrintOption[], rates: Record<string, string | null>, deductionBps: number): PartnerPrintOption[] {
  const shared = partnerBaseItems(items, options);
  return fundPartnerPrintOptions(options, partnerQuoteTotalCents(applyPartnerRates(shared, rates)), sumAmountCents(shared), deductionBps);
}

/** Add every reviewed quantity without duplicating sources or replacing edited prices. */
export function addPartnerPrintOptions(existing: PartnerPrintOption[], candidates: PartnerPrintCandidate[], currency: string, baseCents: number, internalBaseCents: number, deductionBps: number, showAdministrationFee = false): PartnerPrintOption[] {
  const included = new Set(existing.map((option) => option.sourceQuoteId));
  const additions = candidates.flatMap((candidate) => {
    if (candidate.currency !== currency || included.has(candidate.sourceQuoteId)) return [];
    included.add(candidate.sourceQuoteId);
    return [{ sourceQuoteId: candidate.sourceQuoteId, currency, quantity: candidate.quantity,
      printingCostCents: candidate.printingCostCents,
      ...(candidate.shippingCostCents === undefined ? {} : { shippingCostCents: candidate.shippingCostCents }),
      partnerAmountCents: 0, label: candidate.shippingCostCents ? "Printing and shipping" : "Printing" }];
  });
  if (existing.length + additions.length > 30) throw new Error("A partner quote can include up to 30 printing options.");
  const priced = showAdministrationFee
    ? additions.map(option => ({ ...option, partnerAmountCents: printOptionCostCents(option) }))
    : fundPartnerPrintOptions(additions, baseCents, internalBaseCents, deductionBps);
  return [...existing, ...priced];
}

/** Keep the working printing and shipping amounts out of per-quantity totals. */
export function partnerBaseItems<T extends { category?: string }>(
  items: T[],
  options?: ReadonlyArray<{ shippingCostCents?: number }>,
) {
  if (!options?.length) return items;
  const hasPerQuantityShipping = options.some(option => option.shippingCostCents !== undefined);
  return items.filter(item => item.category !== "print_ship" && (!hasPerQuantityShipping || item.category !== "shipping_handling"));
}

type FeeBasis = { subtotalCents: number; feeCents: number };
export type PartnerFeeSchedule = { deductionBps: number; base: FeeBasis; options: Record<string, FeeBasis> };

export function partnerPerCopySubtotalCents(presentation: Pick<PartnerQuotePresentation, "perCopyQuantity" | "perCopyUnitPrice">): number {
  return (presentation.perCopyQuantity ?? 0) * Math.round(Number(presentation.perCopyUnitPrice ?? 0) * 100);
}

export function partnerFeeSchedule(items: PartnerQuoteLine[], presentation: PartnerQuotePresentation | null | undefined): PartnerFeeSchedule | null {
  if (!presentation?.showAdministrationFee) return null;
  const options = presentation.mode === "itemized" ? presentation.printOptions ?? [] : [];
  const baseItems = partnerBaseItems(items, options);
  const internalCents = sumAmountCents(baseItems);
  const subtotalCents = presentation.mode === "per_copy"
    ? partnerPerCopySubtotalCents(presentation)
    : partnerQuoteTotalCents(baseItems);
  const feeBasis = (subtotalCents: number, costs: number): FeeBasis => ({
    subtotalCents,
    feeCents: uncoveredAdministrationFeeCents(subtotalCents, costs, presentation.deductionBps),
  });
  return {
    deductionBps: presentation.deductionBps,
    base: feeBasis(subtotalCents, internalCents),
    options: Object.fromEntries(options.map(option => [option.sourceQuoteId,
      feeBasis(subtotalCents + option.partnerAmountCents, internalCents + printOptionCostCents(option)),
    ])),
  };
}

export function partnerShareFeeSchedule(items: PartnerQuoteLine[], presentation: PartnerQuotePresentation | null | undefined): PartnerFeeSchedule | null {
  return partnerFeeSchedule(items, presentation?.mode === "per_copy"
    ? { ...presentation, mode: "itemized", printOptions: [] }
    : presentation);
}

/** An allocated quote pays its proportion of the fee for the same print choice. */
export function partnerFeeCents(schedule: PartnerFeeSchedule | null | undefined, subtotalCents: number, sourceQuoteId?: string): number {
  const basis = sourceQuoteId ? schedule?.options[sourceQuoteId] : schedule?.base;
  return basis && basis.subtotalCents > 0
    ? Math.round(basis.feeCents * (Math.max(0, subtotalCents) / basis.subtotalCents))
    : 0;
}

export function partnerQuotePrices(items: PartnerQuoteLine[], options: PartnerPrintOption[] = [], fee?: PartnerFeeSchedule | null) {
  const baseCents = partnerQuoteTotalCents(partnerBaseItems(items, options));
  const prices = options.map(option => {
    const subtotal = baseCents + option.partnerAmountCents;
    return subtotal + partnerFeeCents(fee, subtotal, option.sourceQuoteId);
  });
  const total = baseCents + partnerFeeCents(fee, baseCents);
  return { baseCents, minimumCents: prices.length ? Math.min(...prices) : total, maximumCents: prices.length ? Math.max(...prices) : total };
}

/** Only copy a quote from this project's eligible scope, in the budget currency. */
export function reviewPartnerPrintOptions(options: PartnerPrintOption[], existing: PartnerPrintOption[], candidates: PartnerPrintCandidate[], currency: string) {
  if (new Set(options.map((option) => option.sourceQuoteId)).size !== options.length) {
    throw new Error("Each printer quote can only be added once.");
  }
  if (options.some(option => option.shippingCostCents !== undefined) && options.some(option => option.shippingCostCents === undefined)) {
    throw new Error("Review shipping for each quantity before saving these printing options.");
  }
  return options.map((option) => {
    if (option.currency !== currency) throw new Error("Printing options must use the budget currency. Remove and review these options again.");
    const previous = existing.find((saved) => saved.sourceQuoteId === option.sourceQuoteId);
    if (previous && previous.quantity === option.quantity && previous.printingCostCents === option.printingCostCents && previous.shippingCostCents === option.shippingCostCents) return option;
    const source = candidates.find((candidate) => candidate.sourceQuoteId === option.sourceQuoteId);
    if (!source || source.currency !== currency || source.quantity !== option.quantity || source.printingCostCents !== option.printingCostCents || source.shippingCostCents !== option.shippingCostCents) {
      throw new Error("A printer quote changed or is unavailable in this budget currency. Refresh and review it again.");
    }
    return option;
  });
}
