import { z } from "zod";

export const SHIPPING_LINE_LABEL = "Shipping and handling (estimate)";
export const BOOK_PACKING_ALLOWANCE = 0.15;

const shippingSpecsSchema = z.object({
  widthMm: z.number().min(0).max(2000),
  heightMm: z.number().min(0).max(2000),
  textPages: z.number().int().min(0).max(1_000_000),
  copies: z.number().int().min(0).max(2_147_483_647),
  textPaper: z.string().max(300),
  coverPaper: z.string().max(300),
  binding: z.string().max(300),
  packedCbm: z.number().positive().max(1_000_000).optional(),
});

export const shippingEstimateInputSchema = z.object({
  specs: shippingSpecsSchema,
  expectedTotalCents: z.number().int().positive().max(999_999_999_999),
});

export type ShippingSpecs = z.infer<typeof shippingSpecsSchema>;
export type ShippingEstimateInput = z.infer<typeof shippingEstimateInputSchema>;
export type ShippingRates = { currency: string; ratePerCbm: number; handlingFee: number };

export function shippingRatesFromWorkspace(settings: {
  defaultCurrency: string;
  rateShippingPerCbm: string;
  shippingHandlingFee: string;
}): ShippingRates {
  return {
    currency: settings.defaultCurrency.toUpperCase(),
    ratePerCbm: Number(settings.rateShippingPerCbm),
    handlingFee: Number(settings.shippingHandlingFee),
  };
}

function paperCaliper(spec: string, defaultGsm?: number) {
  const caliper = Number(spec.match(/\b(\d+(?:\.\d+)?)\s*(?:[µμu]m\b|microns?\b)/i)?.[1]);
  if (caliper > 0) return { microns: caliper, assumedWeight: false };

  const weight = Number(spec.match(/\b(\d+(?:\.\d+)?)\s*(?:gsm\b|g\s*\/\s*m(?:²|\^?2))/i)?.[1]);
  const gsm = weight > 0 ? weight : defaultGsm;
  if (gsm === undefined) return null;

  // Typical paper bulk figures from Cloudprinter. Use a stated bulk when available.
  const statedBulk = Number(spec.match(/\bbulk\s*[:=]?\s*(\d+(?:\.\d+)?)/i)?.[1]);
  const bulk = statedBulk > 0 ? statedBulk
    : /\buncoated\b/i.test(spec) ? 1.22
    : /\bgloss(?:y)?\b/i.test(spec) ? 0.8
    : /\b(?:coated|art paper|silk|matt[e]?)\b/i.test(spec) ? 0.9
    : 1.22;
  return { microns: gsm * bulk, assumedWeight: !(weight > 0) };
}

export function estimateBookShipping(input: ShippingSpecs, rates: ShippingRates) {
  const parsed = shippingSpecsSchema.safeParse(input);
  if (!parsed.success) return null;
  const { widthMm, heightMm, textPages, copies, textPaper, coverPaper, binding, packedCbm } = parsed.data;

  let volumeCbm = packedCbm;
  let thicknessMm: number | null = null;
  let assumedTextWeight = false;
  if (volumeCbm === undefined) {
    if (!widthMm || !heightMm || !textPages || !copies) return null;

    const text = paperCaliper(textPaper, 80)!;
    const cover = paperCaliper(coverPaper);
    const hardcover = /\b(?:hard[\s-]?(?:cover|back|bound)|case[\s-]?(?:bound|wrap|binding|covered))\b/i.test(binding);
    // Allow 3 mm per hard cover board and 3 mm of overhang at each trim edge.
    const overhang = hardcover ? 6 : 0;
    const coverThickness = hardcover ? 3 : (cover?.microns ?? 500) / 1000;
    thicknessMm = Math.ceil(textPages / 2) * text.microns / 1000 + 2 * coverThickness;
    assumedTextWeight = text.assumedWeight;
    volumeCbm = (widthMm + overhang) * (heightMm + overhang) * thicknessMm * copies
      / 1_000_000_000 * (1 + BOOK_PACKING_ALLOWANCE);
  }

  const freightCents = Math.round(volumeCbm * Math.round(rates.ratePerCbm * 100));
  const handlingCents = Math.round(rates.handlingFee * 100);
  const totalCents = freightCents + handlingCents;
  if (!Number.isSafeInteger(totalCents) || totalCents < 0 || totalCents > 999_999_999_999) return null;
  return { volumeCbm, thicknessMm, assumedTextWeight, freightCents, handlingCents, totalCents };
}

export function reviewShippingEstimate(
  input: ShippingEstimateInput,
  rates: ShippingRates,
  currency: string,
): { error: string } | { amount: string; notes: string } {
  if (currency.toUpperCase() !== rates.currency) {
    return { error: `Shipping defaults use ${rates.currency}. Use that currency for this estimate.` };
  }
  const estimate = estimateBookShipping(input.specs, rates);
  if (!estimate || estimate.totalCents !== input.expectedTotalCents) {
    return { error: "The shipping estimate changed. Reload the page and review the current amount." };
  }
  const amount = (estimate.totalCents / 100).toFixed(2);
  const notes = [
    `${estimate.volumeCbm.toFixed(6)} m³ ${input.specs.packedCbm === undefined ? `estimated for ${input.specs.copies} copies` : "entered from packed volume"}`,
    `${rates.currency} ${rates.ratePerCbm.toFixed(2)} per m³`,
    `${rates.currency} ${rates.handlingFee.toFixed(2)} handling`,
  ].join(" · ");
  return { amount, notes };
}
