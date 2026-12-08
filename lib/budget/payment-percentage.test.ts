import { describe, expect, it } from "vitest";
import { percentageAmountCents, suggestPercentagePayments } from "./payment-percentage";

const payments = [
  { id: "signing", amount: "0.00", currency: "USD", notes: "After pilot acceptance, transfer 27% of the total amount (USD 12,683.57)" },
  { id: "fee", amount: "312.95", currency: "USD", notes: "A USD 312.95 archive license fee is payable to the licensor" },
  { id: "final", amount: "0.00", currency: "USD", notes: "73% of the total payment after the catalog goes live" },
];

describe("percentage expected payments", () => {
  it("calculates both installments from the stated total, without dividing by the separate fee or current quotation", () => {
    const result = suggestPercentagePayments(payments, { total: 30_000, currency: "USD" });
    expect([...result.keys()]).toEqual(["signing", "final"]);
    expect(result.get("final")).toEqual({ percentage: 73, totalCents: 1_268_357, amountCents: 925_901, source: "payment_terms" });
    expect(result.get("signing")?.amountCents).toBe(342_456);
  });

  it("uses unequal percentages and keeps the odd cent on the final missing installment", () => {
    const result = suggestPercentagePayments([
      { id: "first", amount: null, currency: "EUR", notes: "30% of the total payment" },
      { id: "last", amount: null, currency: "EUR", notes: "Remaining 70% of the total payment" },
    ], { total: 100.05, currency: "EUR" });
    expect([...result.values()].map((row) => row.amountCents)).toEqual([3002, 7003]);
    const savedFirst = suggestPercentagePayments([
      { id: "first", amount: "290.46", currency: "USD", notes: "40% of the total payment" },
      { id: "last", amount: null, currency: "USD", notes: "60% of the total payment" },
    ], { total: 726.13, currency: "USD" });
    expect([...savedFirst.keys()]).toEqual(["last"]);
    expect(savedFirst.get("last")?.amountCents).toBe(43567);
  });

  it("requires an unambiguous total and currency and preserves saved amounts", () => {
    expect(suggestPercentagePayments([
      payments[0], { ...payments[2], notes: "73% at launch. Total funding: USD 14,082.76" },
    ], { total: 12683.57, currency: "USD" }).size).toBe(0);
    const withoutStatedTotal = [{ ...payments[2], currency: "EUR" }];
    expect(suggestPercentagePayments(withoutStatedTotal, { total: 12683.57, currency: "USD" }).size).toBe(0);
    expect(suggestPercentagePayments(payments.map((row) => ({ ...row, amount: "100.00" }))).size).toBe(0);
    expect(percentageAmountCents(100, 150)).toBeNull();
    expect(percentageAmountCents(0, 50)).toBeNull();
  });
});
