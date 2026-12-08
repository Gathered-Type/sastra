import { describe, expect, it } from "vitest";

import { STANDARD_LINES, DEFAULT_LANGUAGE_EXPANSION_FACTOR, committedFundingTotal, receivedContributionsTotal, lineAmount, lineAmountCents, lineQuantity, rateForCategory, sumAmountCents, type BudgetRates } from "@/lib/budget/compute";

const DEFAULT_RATES: BudgetRates = {
  rateTranslation: "0.081",
  rateProofreading: "0.027",
  rateEditing: "0.044",
  rateCoverDesign: "340",
  rateTypesetting: "8",
  rateProjectManagement: "415",
  ratePrintShip: "6800",
  rateAudiobook: "0.125",
  rateVideoSeries: "0.052",
};

describe("lineAmount (integer-cents, no float drift)", () => {
  it("multiplies quantity × unit price to 2dp", () => {
    expect(lineAmount(7250, "0.081")).toBe("587.25");
    expect(lineAmount(7250, "0.027")).toBe("195.75");
    expect(lineAmount(1, "340")).toBe("340.00");
    expect(lineAmount(29, "8")).toBe("232.00");
    expect(lineAmount(1, "6800")).toBe("6800.00");
  });

  it("rounds half-up at the cent", () => {
    expect(lineAmountCents(1, "0.005")).toBe(1); // 0.5c → 1c
    expect(lineAmount(3, "0.333")).toBe("1.00"); // 0.999 → 1.00
  });

  it("treats invalid input as zero", () => {
    expect(lineAmount("", "")).toBe("0.00");
    expect(lineAmount(null, undefined)).toBe("0.00");
  });
});

describe("lineQuantity", () => {
  const basis = { wordCount: 7250, wordsPerPage: 250 };
  it("word-driven → word count", () => {
    expect(lineQuantity("words", basis)).toBe(7250);
  });
  it("pages → estimated target-language pages from words when no source page count exists", () => {
    expect(lineQuantity("pages", basis)).toBe(Math.ceil(29 * DEFAULT_LANGUAGE_EXPANSION_FACTOR));
    expect(lineQuantity("pages", { ...basis, languageExpansionFactor: 1 })).toBe(29);
  });
  it("pages → source pages × target-language expansion when source pages exist", () => {
    expect(
      lineQuantity("pages", {
        ...basis,
        sourcePageCount: 80,
        languageExpansionFactor: 1.25,
      })
    ).toBe(100);
  });
  it("flat units → 1", () => {
    expect(lineQuantity("cover", basis)).toBe(1);
    expect(lineQuantity("project", basis)).toBe(1);
    expect(lineQuantity("flat", basis)).toBe(1);
  });
  it("guards divide-by-zero", () => {
    expect(lineQuantity("pages", { wordCount: 7250, wordsPerPage: 0 })).toBe(0);
  });
});

describe("standard quotation fixture", () => {
  it("totals eight standard quotation lines without seeding Print / Ship", () => {
    const basis = { wordCount: 7250, wordsPerPage: 250, languageExpansionFactor: 1 };
    let cents = 0;
    for (const line of STANDARD_LINES) {
      const qty = lineQuantity(line.unit, basis);
      const price = rateForCategory(line.category, DEFAULT_RATES);
      cents += lineAmountCents(qty, price);
    }
    // Print / Ship is no longer seeded — the print cost is
    // driven by the printer quote for a chosen copy count instead.
    expect(STANDARD_LINES).toHaveLength(8);
    expect(STANDARD_LINES.some((l) => l.category === "print_ship")).toBe(false);
    expect((cents / 100).toFixed(2)).toBe("3372.25");
  });
});

describe("sumAmountCents", () => {
  it("sums stored amount strings into whole cents", () => {
    expect(sumAmountCents([{ amount: "587.25" }, { amount: "195.75" }])).toBe(
      78300
    );
  });
});

describe("committedFundingTotal", () => {
  it("shows a signed agreement schedule as committed funding", () => {
    expect(committedFundingTotal(0, 8650)).toBe(8650);
  });

  it("does not double-count line-level Raised and its payment schedule", () => {
    expect(committedFundingTotal(8650, 8650)).toBe(8650);
  });

  it("adds unrelated received contributions", () => {
    expect(committedFundingTotal(8650, 8650, 500)).toBe(9150);
  });

  it("keeps an overpayment in committed funding without counting its linked receipt twice", () => {
    const extra = receivedContributionsTotal(
      [{ id: "linked", amount: "2742.63" }, { id: "gift", amount: "100.00" }, { id: "refund", amount: "-32.63" }],
      [{ receiptId: "linked", amount: "2630.00" }]
    );
    expect(extra).toBe(180);
    expect(committedFundingTotal(0, 5260, extra)).toBe(5440);
  });
});
