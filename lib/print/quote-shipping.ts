import { z } from "zod";
import { estimateBookShipping, type ShippingRates, type ShippingSpecs } from "@/lib/budget/shipping-estimate";

const shippingCents = z.number().int().nonnegative().max(999_999_999_999);
export const quoteShippingDraftSchema = z.object({
  mode: z.enum(["calculate", "fixed", "included", "exclude"]),
  packedCbm: z.number().positive().max(1_000_000).optional(),
  fixedCents: shippingCents.optional(),
  handlingCents: shippingCents.nullable().optional(),
  expectedCents: shippingCents,
});

export type QuoteShippingDraft = z.infer<typeof quoteShippingDraftSchema>;
export type QuoteShipping = {
  mode: QuoteShippingDraft["mode"];
  copies: number;
  currency: string;
  amountCents: number;
  handlingCents?: number;
  usesWorkspaceHandling?: true;
  packedCbm?: number;
  estimatedCbm?: number;
};

export function shippingForQuote(
  quote: { quantityCps: number | null; currency: string; shippingEstimate?: QuoteShipping | null },
): QuoteShipping | null {
  const saved = quote.shippingEstimate;
  return saved && saved.copies === quote.quantityCps && saved.currency === quote.currency ? saved : null;
}

export function quoteShippingPreview(
  draft: Omit<QuoteShippingDraft, "expectedCents">,
  specs: ShippingSpecs,
  currency: string,
  rates: ShippingRates,
): QuoteShipping | null {
  if (!Number.isInteger(specs.copies) || specs.copies <= 0 || specs.copies > 2_147_483_647 || !/^[A-Z]{3}$/.test(currency)) return null;
  if (draft.mode === "calculate" && currency !== rates.currency) return null;
  const estimate = draft.mode === "calculate"
    ? estimateBookShipping({ ...specs, packedCbm: draft.packedCbm }, { ...rates, handlingFee: 0 })
    : null;
  if (draft.mode === "calculate" && !estimate) return null;

  const freightCents = draft.mode === "fixed" ? draft.fixedCents : (estimate?.freightCents ?? 0);
  // Null explicitly uses today's workspace default. Older callers omitted the
  // field and added handling only when calculating freight from specs.
  const useDefault = currency === rates.currency &&
    (draft.handlingCents === null || (draft.handlingCents === undefined && draft.mode === "calculate"));
  const handlingCents = useDefault
    ? Math.round(rates.handlingFee * 100)
    : (draft.handlingCents ?? 0);
  const freight = shippingCents.safeParse(freightCents);
  const handling = shippingCents.safeParse(handlingCents);
  if (!freight.success || !handling.success) return null;
  const amountCents = freight.data + handling.data;
  if (!shippingCents.safeParse(amountCents).success) return null;

  return {
    mode: draft.mode,
    copies: specs.copies,
    currency,
    amountCents,
    handlingCents,
    ...(useDefault ? { usesWorkspaceHandling: true as const } : {}),
    ...(estimate ? {
      estimatedCbm: estimate.volumeCbm,
      ...(draft.packedCbm === undefined ? {} : { packedCbm: draft.packedCbm }),
    } : {}),
  };
}
