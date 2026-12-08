import { expect, it } from "vitest";
import { getFullWirePayment, reviewWirePayment } from "./wire-payment-review";
const quote = { id: "old", kind: "quote", reviewStatus: "accepted", totalAmount: "2376.85", currency: "USD" };
const invoice = { ...quote, id: "invoice", kind: "invoice", totalAmount: "1789.46" };
const full = { id: "full", kind: "full", amount: "2376.85", currency: "USD", quoteId: "old", status: "planned", paidAt: null, wireRequestedAt: null };
const deposit = { ...full, id: "deposit", kind: "deposit", amount: "701.20", quoteId: "invoice" };
const final = { ...deposit, id: "final", kind: "final", amount: "1088.26" };
it("reviews the obsolete 3000-copy full payment against the 2000-copy accepted invoice", () => {
 expect(reviewWirePayment(full, [full, deposit, final], [quote, invoice]).correction).toEqual({ invoiceId: "invoice", amount: "1789.46", currency: "USD", replacedPayments: 2 });
});
it("keeps the corrected single full payment ready", () => {
 const corrected = { ...full, amount: "1789.46", quoteId: "invoice" };
 expect(reviewWirePayment(corrected, [corrected], [quote, invoice])).toEqual({});
});
it("still consolidates duplicate stages when the full amount already matches", () => {
 const corrected = { ...full, amount: "1789.46" };
 expect(reviewWirePayment(corrected, [corrected, deposit, final], [invoice]).correction?.replacedPayments).toBe(2);
});
for (const protectedPayment of [{ ...deposit, paidAt: new Date() }, { ...deposit, wireRequestedAt: new Date() }, { ...deposit, quoteId: null }, { ...deposit, status: "requested" }]) {
 it("does not rewrite paid, requested, or manual schedules", () => {
  const result = reviewWirePayment(full, [full, protectedPayment], [invoice]);
  expect(result.error).toBeTruthy(); expect(result.correction).toBeUndefined();
 });
}
it("does not guess between multiple accepted invoices", () => {
 const result = reviewWirePayment(full, [full], [invoice, { ...invoice, id: "other" }]);
 expect(result.error).toContain("Several"); expect(result.correction).toBeUndefined();
});
it("does not use unaccepted invoices", () => {
 expect(reviewWirePayment(full, [full], [{ ...invoice, reviewStatus: "suggested" }])).toEqual({});
});

it("totals the two scheduled stages of an accepted deposit invoice", () => {
  const order = { ...invoice, kind: "deposit_invoice" };
  const firstStage = { ...deposit, amount: "667.13" };
  const lastStage = { ...final, amount: "1122.33" };
  expect(getFullWirePayment([lastStage, firstStage], [order])).toEqual({
    deposit: firstStage, final: lastStage, amount: "1789.46", currency: "USD",
  });
});

it("blocks a combined wire when the schedule risks mixing or duplicating payments", () => {
  const invalidSchedules: Parameters<typeof getFullWirePayment>[0][] = [
    [deposit, final, full],
    [deposit, { ...final, status: "sending" }],
    [{ ...deposit, wireRequestedAt: new Date() }, final],
    [{ ...deposit, paidAt: new Date() }, final],
    [deposit, { ...final, currency: "EUR" }],
    [deposit, { ...final, quoteId: "old" }],
    [deposit, { ...final, amount: "999.00" }],
  ];
  for (const payments of invalidSchedules) {
    expect(getFullWirePayment(payments, [invoice])).toBeNull();
  }
});
