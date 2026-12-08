import { expect, it } from "vitest";

import { campaignKey, planSeriesDraw, planSeriesRefund, seriesReturnLimit, summarizeBookSeries } from "./model";

it("counts pooled money toward the ask and leaves it unchanged when funds move to a book", () => {
  const original = { grossCents: 1_000_000, netCents: 900_000, books: [
    { goalCents: 800_000, assignedCents: 600_000, status: "active" as const },
    { goalCents: 700_000, assignedCents: 0, status: "active" as const },
    { goalCents: 500_000, assignedCents: 0, status: "active" as const },
    { goalCents: null, assignedCents: 0, status: "active" as const },
  ] };
  expect(summarizeBookSeries(original)).toMatchObject({ stillToRaiseCents: 1_100_000, needsAssignmentCents: 1_400_000, readyCents: 300_000, deductionsCents: 100_000, missingGoals: 1 });
  original.books[0].assignedCents += 200_000;
  expect(summarizeBookSeries(original)).toMatchObject({ stillToRaiseCents: 1_100_000, needsAssignmentCents: 1_200_000, readyCents: 100_000, assignedCents: 800_000 });
  expect(summarizeBookSeries({ ...original, netCents: 2_100_000, grossCents: 2_200_000 }))
    .toMatchObject({ stillToRaiseCents: 0, needsAssignmentCents: 1_200_000, readyCents: 1_300_000 });
});

it("does not ask again for work already funded on a closed book", () => {
  const result = summarizeBookSeries({ grossCents: 900, netCents: 900, books: [
    { goalCents: 1_000, assignedCents: 800, status: "funded" },
    { goalCents: 500, assignedCents: 0, status: "active" },
  ] });
  expect(result).toMatchObject({ stillToRaiseCents: 400, needsAssignmentCents: 500, goalCents: 1300, readyCents: 100 });
});

it("reserves funds for current book goals before showing money available for more books", () => {
  const existing = { goalCents: 600_000, assignedCents: 300_000, status: "active" as const };
  const totals = { netCents: 1_203_740, grossCents: 1_203_740 };
  expect(summarizeBookSeries({ ...totals, books: [existing] }))
    .toMatchObject({ readyCents: 903_740, needsAssignmentCents: 300_000, surplusCents: 603_740 });

  const newBook = { ...existing, assignedCents: 0 };
  expect(summarizeBookSeries({ ...totals, books: [existing, newBook] }))
    .toMatchObject({ stillToRaiseCents: 0, surplusCents: 3_740 });
  expect(summarizeBookSeries({ ...totals, books: [existing, { ...newBook, goalCents: 700_000 }] }))
    .toMatchObject({ stillToRaiseCents: 96_260, surplusCents: 0 });
});

it("sources the exact net amount in order and refuses a draw beyond the source balance", () => {
  const sources = [{ id: "first", balanceCents: 501 }, { id: "second", balanceCents: 500 }];
  expect(planSeriesDraw(800, sources)).toEqual([{ id: "first", cents: 501 }, { id: "second", cents: 299 }]);
  expect(planSeriesDraw(1002, sources)).toBeNull();
});

it("uses the original donation's balance first and records a shortfall if fees are retained", () => {
  const gift = { grossCents: 1000, netCents: 900, availableCents: 200, books: [
    { id: "first", balanceCents: 400 }, { id: "second", balanceCents: 300 },
  ] };
  expect(planSeriesRefund(gift, 300, 250)).toEqual({ draws: [{ id: "first", cents: 50 }], shortfallCents: 0 });
  expect(planSeriesRefund(gift, 1000, 1000)).toEqual({ draws: [{ id: "first", cents: 400 }, { id: "second", cents: 300 }], shortfallCents: 100 });
  expect(planSeriesRefund(gift, 1100, 1000)).toBeNull();
});

it("protects both scoped spend and the book's overall available funds when returning an assignment", () => {
  const base = { assigned: 1000, otherCoverage: 400, scopedSpend: 900, netFunds: 1400, totalSpend: 900 };
  expect(seriesReturnLimit(base)).toBe(500);
  expect(seriesReturnLimit({ ...base, totalSpend: 1100 })).toBe(300);
  expect(seriesReturnLimit({ ...base, otherCoverage: 0 })).toBe(100);
});

it("does not reuse campaign matches across import sources or treat a display label as an ID", () => {
  const original = campaignKey("Monthly CSV", "23", "Earlier label");
  expect(campaignKey("Monthly CSV", "23", "New label")).toBe(original);
  expect(campaignKey("Another CSV", "23", "New label")).not.toBe(original);
  expect(campaignKey("Monthly CSV", null, "23")).not.toBe(original);
  expect(campaignKey(null, "23", "New label")).toBeNull();
});
