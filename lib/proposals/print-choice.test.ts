import { expect, it } from "vitest";

import { printChoiceWork, rebuildPrintChoices } from "./print-choice";

const option = (sourceQuoteId: string, quantity: number, partnerAmountCents: number) => ({
  sourceQuoteId,
  currency: "USD",
  quantity,
  printingCostCents: partnerAmountCents,
  partnerAmountCents,
  label: "Printing",
});
const options = [
  option("a2222222-2222-4222-8222-222222222222", 2000, 130_000),
  option("a1111111-1111-4111-8111-111111111111", 1000, 100_000),
];

it("prices each option as shared costs plus printing and flags prices that no longer match the proposal", () => {
  const quotation = { lines: [{ amountCents: 40_000 }, { amountCents: 20_000 }], printOptions: options };
  const asSent = rebuildPrintChoices({ askedCents: 160_000, quotation, projectBaseCents: 0, projectOptions: [] });
  expect(asSent.choices.map((choice) => [choice.quantity, choice.totalCents])).toEqual([
    [1000, 160_000],
    [2000, 190_000],
  ]);
  expect(asSent.matchesSent).toBe(true);
  // The quotation changed after sending: the partner may have seen other prices.
  expect(rebuildPrintChoices({ askedCents: 155_000, quotation, projectBaseCents: 0, projectOptions: [] }).matchesSent).toBe(false);
  expect(printChoiceWork(asSent.choices[1])).toBe("printing of 2,000 copies");
});
