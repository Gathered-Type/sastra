import { describe, expect, it } from "vitest";

import type { ParsedPrinterQuote } from "./parser";
import { reconcileTextQuotes } from "./text-quote-reconcile";

function quote(overrides: Partial<ParsedPrinterQuote> = {}): ParsedPrinterQuote {
  return {
    kind: "quote",
    invoiceNumber: null,
    issueDate: null,
    title: null,
    quantityCps: null,
    unitPrice: null,
    totalAmount: null,
    depositAmount: null,
    balanceAmount: null,
    currency: "USD",
    trimWidthMm: null,
    trimHeightMm: null,
    textPages: null,
    coverPages: null,
    textSpec: null,
    coverSpec: null,
    binding: null,
    deliveryLocation: null,
    paymentTerms: null,
    latestProofUrl: null,
    ...overrides,
  };
}

// The sample quote's tiers, as the regex parser reads them (including the
// smushed "2.16per cpy").
const regexTiers: ParsedPrinterQuote[] = [
  quote({ quantityCps: 1100, unitPrice: "2.640", totalAmount: "2904.00" }),
  quote({ quantityCps: 2200, unitPrice: "2.160", totalAmount: "4752.00" }),
  quote({ quantityCps: 3300, unitPrice: "1.870", totalAmount: "6171.00" }),
  quote({ quantityCps: 4400, unitPrice: "1.680", totalAmount: "7392.00" }),
];

describe("reconcileTextQuotes", () => {
  it("re-adds a tier the AI omitted entirely (the smushed 2,200 tier)", () => {
    // The model returned only the cleanly-formatted tiers, dropping 2,200.
    const aiTiers = [
      quote({ quantityCps: 1100, unitPrice: "2.64", totalAmount: "2904.00" }),
      quote({ quantityCps: 3300, unitPrice: "1.87", totalAmount: "6171.00" }),
      quote({ quantityCps: 4400, unitPrice: "1.68", totalAmount: "7392.00" }),
    ];

    const result = reconcileTextQuotes(aiTiers, regexTiers, {
      currencyStated: true,
    });

    const tier2200 = result.find((r) => r.quote.quantityCps === 2200);
    expect(tier2200).toBeDefined();
    expect(tier2200?.quote.unitPrice).toBe("2.160");
    expect(tier2200?.quote.totalAmount).toBe("4752.00");
    expect(tier2200?.source).toBe("regex_fallback");
    expect(tier2200?.flags.some((f) => f.kind === "regex_recovered")).toBe(true);
    // Every quantity survives.
    expect(result.map((r) => r.quote.quantityCps).sort()).toEqual([
      1100, 2200, 3300, 4400,
    ]);
  });

  it("backfills a price the AI returned as null on a tier it did keep", () => {
    const aiTiers = [
      quote({ quantityCps: 1100, unitPrice: "2.64", totalAmount: "2904.00" }),
      // Kept the 2,200 tier but couldn't read the smushed price.
      quote({ quantityCps: 2200, unitPrice: null, totalAmount: null }),
    ];

    const result = reconcileTextQuotes(aiTiers, regexTiers, {
      currencyStated: true,
    });

    const tier2200 = result.find((r) => r.quote.quantityCps === 2200);
    expect(tier2200?.quote.unitPrice).toBe("2.160");
    expect(tier2200?.quote.totalAmount).toBe("4752.00");
    expect(tier2200?.source).toBe("ai");
    expect(
      tier2200?.flags.some(
        (f) => f.kind === "regex_recovered" && f.field === "unitPrice"
      )
    ).toBe(true);
    // No duplicate 2,200 tier gets appended.
    expect(result.filter((r) => r.quote.quantityCps === 2200)).toHaveLength(1);
  });

  it("leaves fully-read AI tiers untouched", () => {
    const aiTiers = regexTiers.map((r) => quote({ ...r }));
    const result = reconcileTextQuotes(aiTiers, regexTiers, {
      currencyStated: true,
    });
    expect(result).toHaveLength(4);
    expect(result.every((r) => r.source === "ai")).toBe(true);
  });

  it("backfills quote specs that the AI omitted", () => {
    const regex = [
      quote({
        quantityCps: 6_500,
        unitPrice: "1.280",
        totalAmount: "8320.00",
        title: "The Example Foldout",
        trimWidthMm: "132.00",
        trimHeightMm: "198.00",
        textPages: 120,
        textSpec: "Offset 105g matte stock",
        coverSpec: "Coated 290g C1S",
        binding: "PUR bound softcover",
        deliveryLocation: "Sample Dispatch Bay",
      }),
    ];
    const ai = [
      quote({
        quantityCps: 6_500,
        unitPrice: "1.280",
        totalAmount: "8320.00",
      }),
    ];

    const [result] = reconcileTextQuotes(ai, regex, {
      currencyStated: true,
    });

    expect(result.quote).toMatchObject({
      title: "The Example Foldout",
      trimWidthMm: "132.00",
      trimHeightMm: "198.00",
      textPages: 120,
      textSpec: "Offset 105g matte stock",
      coverSpec: "Coated 290g C1S",
      binding: "PUR bound softcover",
      deliveryLocation: "Sample Dispatch Bay",
    });
    expect(
      result.flags.some(
        (flag) => flag.field === "_specs" && flag.kind === "regex_recovered"
      )
    ).toBe(true);
  });
});
