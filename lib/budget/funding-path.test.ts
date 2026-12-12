import { describe, expect, it } from "vitest";

import {
  buildFundingPath,
  expectedPaymentTriggerLabel,
  fundingPathAttention,
  openDonationPromiseCents,
  splitAgreedAmount,
} from "./funding-path";

const today = new Date("2036-10-24T00:00:00Z");
const proposal = (patch: Record<string, unknown> = {}) => ({
  id: "p1",
  status: "sent",
  fundingPath: null,
  agreedAmount: null,
  totalAmount: "9300.00",
  sentAt: "2036-10-12T00:00:00Z",
  ...patch,
});

describe("buildFundingPath", () => {
  it("keeps invoice-only commitments separate from receipts through invoice sending and payment", () => {
    const input = {
      proposals: [proposal({ status: "accepted", fundingPath: "invoice_only", agreedAmount: "1675.43" })],
      payments: [
        { id: "first", proposalId: "p1", amount: "837.71", paidAt: null as string | null, receiptId: null as string | null, trigger: "on_signing", invoiceStatus: null as string | null },
        { id: "final", proposalId: "p1", amount: "837.72", paidAt: null as string | null, receiptId: null as string | null, trigger: "on_completion", invoiceStatus: null as string | null },
      ],
      receipts: [] as { id: string; proposalId: string; amount: string }[],
      today,
    };
    expect(buildFundingPath(input)[0]).toMatchObject({
      answer: "invoice_only", promisedCents: 167543, receivedCents: 0,
      nextStep: "send_invoice", invoicePayment: { id: "first", amountCents: 83771 },
    });
    expect(expectedPaymentTriggerLabel("on_signing", "invoice_only")).toBe("On invoice");
    input.payments[0].invoiceStatus = "sent";
    expect(buildFundingPath(input)[0]).toMatchObject({ nextStep: "open_payments", receivedCents: 0 });
    input.payments[0].paidAt = "2036-10-24";
    input.payments[0].receiptId = "r1";
    input.receipts.push({ id: "r1", proposalId: "p1", amount: "837.71" });
    expect(buildFundingPath(input)[0]).toMatchObject({ promisedCents: 167543, receivedCents: 83771, unpaidPaymentCount: 1 });
  });

  it("asks for an answer while a proposal waits, even after money arrives", () => {
    const [row] = buildFundingPath({
      proposals: [proposal()],
      payments: [],
      receipts: [{ id: "r1", proposalId: "p1", amount: "500.00" }],
      today,
    });
    expect(row).toMatchObject({
      answer: "waiting",
      nextStep: "record_answer",
      promisedCents: null,
      receivedCents: 50000,
      waitingDays: 12,
    });
  });

  it("uses scheduled payments as the promise and counts each receipt once", () => {
    const [row] = buildFundingPath({
      proposals: [
        proposal({ status: "accepted", fundingPath: "no_mou", agreedAmount: "9300.00" }),
      ],
      payments: [
        { id: "m1", proposalId: "p1", amount: "2670.00", paidAt: "2036-10-17", receiptId: "r1" },
        { id: "m2", proposalId: "p1", amount: "4180.00", paidAt: null, receiptId: null },
        { id: "other", proposalId: null, amount: "900.00", paidAt: null, receiptId: null },
      ],
      // The receipt paid more than scheduled and is also linked directly.
      receipts: [{ id: "r1", proposalId: "p1", amount: "3040.00" }],
      today,
    });
    expect(row).toMatchObject({
      answer: "no_mou",
      promisedCents: 685000,
      receivedCents: 304000,
      expectedPaymentCount: 2,
      nextStep: "open_payments",
    });
  });

  it("asks for the signing invoice until it is sent, then waits for the money", () => {
    const input = (invoiceStatus: string | null) => ({
      proposals: [proposal({ status: "accepted", fundingPath: "no_mou", agreedAmount: "2140.82" })],
      payments: [
        { id: "m2", proposalId: "p1", amount: "1070.41", paidAt: null, trigger: "on_completion", invoiceStatus: null },
        { id: "m1", proposalId: "p1", amount: "1070.41", paidAt: null, trigger: "on_signing", invoiceStatus },
      ],
      receipts: [],
      today,
    });
    const [ready] = buildFundingPath(input(null));
    expect(ready).toMatchObject({
      nextStep: "send_invoice",
      invoicePayment: { id: "m1", amountCents: 107041, hasInvoice: false },
    });
    expect(fundingPathAttention([ready]).invoiceDue).toEqual([
      { proposalId: "p1", paymentId: "m1", amountCents: 107041 },
    ]);
    expect(buildFundingPath(input("issued"))[0].invoicePayment?.hasInvoice).toBe(true);
    // The completion payment is not invoiced yet.
    expect(buildFundingPath(input("sent"))[0]).toMatchObject({ nextStep: "open_payments", invoicePayment: null });
  });

  it("flags an agreed proposal that has no expected payments", () => {
    const rows = buildFundingPath({
      proposals: [
        proposal({ status: "accepted", fundingPath: "mou", agreedAmount: "9300.00" }),
      ],
      payments: [],
      receipts: [],
      today,
    });
    expect(rows[0]).toMatchObject({ promisedCents: 930000, nextStep: "add_payments" });
    expect(fundingPathAttention(rows).agreedWithoutPaymentsCount).toBe(1);
  });

  it("waits for a donation until the promised amount has arrived", () => {
    const base = {
      proposals: [
        proposal({ status: "accepted", fundingPath: "donation", agreedAmount: "1000.00" }),
      ],
      payments: [],
      today,
    };
    expect(
      buildFundingPath({ ...base, receipts: [{ id: "r1", proposalId: "p1", amount: "400.00" }] })[0]
        .nextStep
    ).toBe("wait_donation");
    expect(
      buildFundingPath({ ...base, receipts: [{ id: "r1", proposalId: "p1", amount: "1000.00" }] })[0]
        .nextStep
    ).toBe("done");
  });
});

describe("openDonationPromiseCents", () => {
  it("counts only the part of a donation promise that has not arrived", () => {
    const promises = openDonationPromiseCents({
      proposals: [
        proposal({ status: "accepted", fundingPath: "donation", agreedAmount: "1000.00" }),
        // No fixed amount, an MoU, and a declined proposal add nothing.
        proposal({ id: "p2", status: "accepted", fundingPath: "donation" }),
        proposal({ id: "p3", status: "accepted", fundingPath: "mou", agreedAmount: "9000.00" }),
        proposal({ id: "p4", status: "declined", fundingPath: "donation", agreedAmount: "700.00" }),
      ],
      payments: [{ id: "m1", proposalId: null, amount: "250.00", receiptId: "r2" }],
      receipts: [
        { id: "r1", proposalId: "p1", amount: "400.00" },
        // Already counted through its scheduled payment.
        { id: "r2", proposalId: "p1", amount: "250.00" },
      ],
    });
    expect(promises).toBe(60000);
  });
});

it("keeps the odd cent on the final payment", () => {
  expect(splitAgreedAmount(100001, 2)).toEqual([50000, 50001]);
  expect(splitAgreedAmount(100001, 1)).toEqual([100001]);
});
