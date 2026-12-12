import { describe, expect, it } from "vitest";

import {
  deductionPercentToBps,
  expectedNetCents,
  grossTargetCents,
  partnerQuoteTotalCents,
  suggestedPerCopyPriceCents,
  suggestPartnerRates,
  uncoveredAdministrationFeeCents,
} from "./compute";

describe("deduction-aware partner quotations", () => {
  it("stores a user-facing percentage as basis points", () => {
    expect(deductionPercentToBps(7.5)).toBe(750);
    expect(deductionPercentToBps(10)).toBe(1000);
    expect(deductionPercentToBps(0.07)).toBe(7);
  });

  it("grosses up costs and never rounds below coverage", () => {
    expect(grossTargetCents(1_241_375, 750)).toBe(1_342_028);
    expect(expectedNetCents(1_342_028, 750)).toBeGreaterThanOrEqual(1_241_375);
  });

  it("rounds per-copy pricing upward to a cent", () => {
    expect(suggestedPerCopyPriceCents(1_241_375, 750, 7_250)).toBe(186);
  });

  it("adds the uncovered fee while keeping existing coverage and unrelated shortfalls out of the line", () => {
    expect(uncoveredAdministrationFeeCents(100000, 100000, 1250)).toBe(14286);
    expect(uncoveredAdministrationFeeCents(107000, 100000, 1250)).toBe(7286);
    expect(uncoveredAdministrationFeeCents(115000, 100000, 1250)).toBe(0);
    const fee = uncoveredAdministrationFeeCents(87500, 100000, 1250);
    expect(expectedNetCents(87500 + fee, 1250)).toBe(87500);
  });

  it("puts the gross-up into selected public rates", () => {
    const items = [
      {
        id: "translation",
        unit: "words" as const,
        quantity: "36500",
        unitPrice: "0.064",
        amount: "2336",
      },
      {
        id: "print",
        unit: "flat" as const,
        quantity: "1",
        unitPrice: "1420",
        amount: "1420",
      },
    ];
    const rates = suggestPartnerRates(items, new Set(["translation"]), 750);
    expect(rates.translation).toBe("0.0724");
    expect(
      partnerQuoteTotalCents([
        { ...items[0], partnerUnitPrice: rates.translation },
        items[1],
      ])
    ).toBeGreaterThanOrEqual(grossTargetCents(375_600, 750));
  });

  it("covers hidden internal costs through the selected public lines", () => {
    const items = [
      {
        id: "print",
        unit: "flat" as const,
        quantity: "4600",
        unitPrice: "1.34",
        amount: "6164",
        partnerVisible: true,
      },
      {
        id: "shipping",
        unit: "flat" as const,
        quantity: "1",
        unitPrice: "1347.62",
        amount: "1347.62",
        partnerVisible: false,
      },
      {
        id: "handling",
        unit: "flat" as const,
        quantity: "1",
        unitPrice: "185",
        amount: "185",
        partnerVisible: false,
      },
    ];

    const rates = suggestPartnerRates(items, new Set(["print"]), 750);
    expect(rates.print).toBe("1.81");
    expect(
      partnerQuoteTotalCents([
        { ...items[0], partnerUnitPrice: rates.print },
        items[1],
        items[2],
      ])
    ).toBeGreaterThanOrEqual(grossTargetCents(769_662, 750));
  });

  it("never underfunds when stored amounts differ from quantity times rate", () => {
    const items = [
      {
        id: "translation",
        unit: "words" as const,
        quantity: "46300",
        unitPrice: "0.0510",
        amount: "2468.00",
      },
      {
        id: "editing",
        unit: "words" as const,
        quantity: "46300",
        unitPrice: "0.0510",
        amount: "2468.00",
      },
      {
        id: "proofreading",
        unit: "words" as const,
        quantity: "46300",
        unitPrice: "0.0130",
        amount: "601.90",
      },
      {
        id: "management",
        unit: "project" as const,
        quantity: "1",
        unitPrice: "368.00",
        amount: "368.00",
      },
    ];

    const rates = suggestPartnerRates(
      items,
      new Set(items.map((item) => item.id)),
      750
    );
    const quoteCents = partnerQuoteTotalCents(
      items.map((item) => ({
        ...item,
        partnerUnitPrice: rates[item.id],
      }))
    );

    expect(rates).toEqual({
      translation: "0.0577",
      editing: "0.0577",
      proofreading: "0.0141",
      management: "397.84",
    });
    expect(quoteCents).toBeGreaterThanOrEqual(
      grossTargetCents(590_590, 750)
    );
    expect(expectedNetCents(quoteCents, 750)).toBeGreaterThanOrEqual(590_590);
  });
});
