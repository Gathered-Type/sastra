import { expect, it } from "vitest";

import { planProposalAnswer, proposalAnswerInput } from "./answer-plan";

const id = "5b0f3c9e-6f0f-4c0a-9a53-0c6b3a2f1d11";
const plan = (
  input: Record<string, unknown>,
  context: Partial<Parameters<typeof planProposalAnswer>[0]> = {}
) =>
  planProposalAnswer({
    input: proposalAnswerInput.parse({ proposalId: id, ...input }),
    proposal: { currency: "USD" },
    budgetCurrency: "USD",
    linkedPaymentCount: 0,
    today: "2036-10-24",
    ...context,
  });

it("splits an MoU answer into signing and completion payments that equal the agreed amount", () => {
  const result = plan({ answer: "mou", agreedAmount: 1000.01, schedule: "two" });
  expect(result).toMatchObject({
    patch: { status: "accepted", fundingPath: "mou", agreedAmount: "1000.01", answeredOn: "2036-10-24" },
    basis: "mou",
    payments: [
      { amount: "500.00", trigger: "on_signing" },
      { amount: "500.01", trigger: "on_completion" },
    ],
  });
});

it("never adds expected payments twice for the same proposal", () => {
  const result = plan(
    { answer: "no_mou", agreedAmount: 800, schedule: "one" },
    { linkedPaymentCount: 1 }
  );
  expect(result).toMatchObject({ basis: "no_mou", payments: [] });
});

it("records invoice-only funding as two exact installments without a signing condition", () => {
  const input = { answer: "invoice_only", agreedAmount: 1675.43, schedule: "two" };
  expect(plan(input)).toMatchObject({
    patch: { status: "accepted", fundingPath: "invoice_only", agreedAmount: "1675.43" },
    basis: "invoice_only",
    payments: [
      { amount: "837.71", trigger: "on_signing", notes: "First of two funding payments on invoice" },
      { amount: "837.72", trigger: "on_completion", notes: "Final funding payment on project completion" },
    ],
  });
  expect(plan(input, { linkedPaymentCount: 2 })).toMatchObject({ payments: [] });
});

it("requires an agreed amount for a set promise but not for a donation", () => {
  expect(plan({ answer: "no_mou", schedule: "one" })).toEqual({
    error: "Enter the amount the partner agreed to.",
  });
  expect(plan({ answer: "donation", schedule: "two" })).toMatchObject({
    patch: { status: "accepted", fundingPath: "donation", agreedAmount: null },
    payments: [],
  });
});

it("does not schedule payments in a currency the budget no longer uses", () => {
  const result = plan(
    { answer: "mou", agreedAmount: 500, schedule: "one" },
    { budgetCurrency: "KHR" }
  );
  expect(result).toHaveProperty("error");
});

it("clears the funding path when a partner declines or the answer is reopened", () => {
  expect(plan({ answer: "declined", agreedAmount: 500 })).toMatchObject({
    patch: { status: "declined", fundingPath: null, agreedAmount: null },
    payments: [],
  });
  expect(plan({ answer: "waiting" })).toMatchObject({
    patch: { status: "sent", fundingPath: null, answeredOn: null },
  });
});

it("records the printing option the partner chose and names it on the expected payments", () => {
  const choices = [
    { sourceQuoteId: "11111111-1111-4111-8111-111111111111", quantity: 1000, label: "Printing", totalCents: 184_197 },
    { sourceQuoteId: "22222222-2222-4222-8222-222222222222", quantity: 2000, label: "Printing", totalCents: 214_082 },
  ];
  const chosen = plan(
    { answer: "no_mou", agreedAmount: 2140.82, schedule: "one", chosenSourceQuoteId: choices[1].sourceQuoteId },
    { printChoices: choices }
  );
  expect(chosen).toMatchObject({
    patch: { agreedAmount: "2140.82", chosenPrintChoice: choices[1] },
    payments: [{ amount: "2140.82", publicDescription: "Project funding (printing of 2,000 copies)" }],
  });
  // An option that is not on the proposal is refused rather than guessed.
  expect(
    plan(
      { answer: "no_mou", agreedAmount: 2140.82, schedule: "one", chosenSourceQuoteId: "33333333-3333-4333-8333-333333333333" },
      { printChoices: choices }
    )
  ).toEqual({ error: expect.stringContaining("changed") });
  expect(
    plan({ answer: "declined", chosenSourceQuoteId: choices[1].sourceQuoteId }, { printChoices: choices })
  ).toMatchObject({ patch: { chosenPrintChoice: null } });
});
