import { z } from "zod";

import { partnerFeeCents, type PartnerFeeSchedule, type PartnerPrintOption } from "@/lib/budget/print-options";

/**
 * One printing option as a partner saw it in a proposal: the quantity and the
 * full project price for that quantity (shared costs plus printing).
 */
export const proposalPrintChoiceSchema = z.object({
  sourceQuoteId: z.uuid(),
  quantity: z.number().int().positive(),
  label: z.string().trim().min(1).max(200),
  totalCents: z.number().int().nonnegative(),
});

export type ProposalPrintChoice = z.infer<typeof proposalPrintChoiceSchema>;

/** Every printing option with its full price, smallest quantity first. */
export function printChoicesFor(
  baseCents: number,
  options: readonly PartnerPrintOption[],
  fee?: PartnerFeeSchedule | null,
): ProposalPrintChoice[] {
  return options
    .map((option) => {
      const subtotal = baseCents + option.partnerAmountCents;
      return {
        sourceQuoteId: option.sourceQuoteId,
        quantity: option.quantity,
        label: option.label,
        totalCents: subtotal + partnerFeeCents(fee, subtotal, option.sourceQuoteId),
      };
    })
    .sort((a, b) => a.quantity - b.quantity);
}

/** Stored JSON is trusted only after it parses. */
export function readPrintChoices(value: unknown): ProposalPrintChoice[] {
  const parsed = z.array(proposalPrintChoiceSchema).safeParse(value);
  return parsed.success ? parsed.data : [];
}

export function readPrintChoice(value: unknown): ProposalPrintChoice | null {
  const parsed = proposalPrintChoiceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function copiesLabel(quantity: number): string {
  return `${quantity.toLocaleString("en-US")} ${quantity === 1 ? "copy" : "copies"}`;
}

/** "printing of 2,000 copies", for invoice and payment descriptions. */
export function printChoiceWork(choice: Pick<ProposalPrintChoice, "label" | "quantity">): string {
  const label = choice.label.trim() || "Printing";
  return `${label.charAt(0).toLowerCase()}${label.slice(1)} of ${copiesLabel(choice.quantity)}`;
}

/**
 * Printing options for a proposal sent before options were saved with it,
 * rebuilt from the partner quotation (or the project quotation) as it is now.
 * `matchesSent` is false when the lowest price no longer equals the amount
 * the proposal asked for, so the prices may differ from what the partner saw.
 */
export function rebuildPrintChoices(input: {
  askedCents: number;
  quotation: { lines: ReadonlyArray<{ amountCents: number }>; printOptions?: PartnerPrintOption[] } | null;
  projectBaseCents: number;
  projectOptions: readonly PartnerPrintOption[];
}): { choices: ProposalPrintChoice[]; matchesSent: boolean } {
  const choices = input.quotation
    ? printChoicesFor(
        input.quotation.lines.reduce((sum, line) => sum + line.amountCents, 0),
        input.quotation.printOptions ?? []
      )
    : printChoicesFor(input.projectBaseCents, input.projectOptions);
  const lowest = choices.length ? Math.min(...choices.map((choice) => choice.totalCents)) : null;
  return { choices, matchesSent: lowest === input.askedCents };
}
