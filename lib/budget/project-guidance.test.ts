import { describe, expect, it } from "vitest";
import { buildProjectFundingOverview, type FundingOverviewInput } from "@/lib/projects/funding-overview";
import { budgetActions, fundingGap, printerAction, projectPrice } from "./project-guidance";
import { suggestedProposalAmounts } from "./partner-quotations";

const cost = {
  id: "a", category: "custom", label: "Editing", partnerLabel: null, partnerUnitPrice: null,
  partnerVisible: true, unit: "flat" as const, quantity: "1", unitPrice: "100", amount: "100",
};
const records: FundingOverviewInput = {
  currency: "USD", costs: [{ amount: "100", amountSecured: "0", amountSpent: "0", currency: "USD" }],
  agreements: [], payments: [], receipts: [], allocations: [], donationReceiptIds: [],
};
const project = {
  items: [cost], presentation: null, quotes: [], proposals: [], funding: buildProjectFundingOverview(records),
};
const quote = { id: "draft", lines: [{ budgetItemId: "a", label: "Editing", amountCents: 6000 }] };
const options = [100, 300].map((quantity, i) => ({
  sourceQuoteId: `00000000-0000-4000-8000-00000000000${i}`, label: "Printing",
  quantity, partnerAmountCents: quantity * 10, currency: "USD", printingCostCents: quantity * 10,
}));
const receipt = { id: "r", currency: "USD", amount: "25", actualNetAmount: null, expectedNetAmount: null, source: null, receivedDate: null };

describe("project walkthroughs", () => {
  it("distinguishes missing costs, zero prices and a printer-only budget", () => {
    for (const items of [[], [{ ...cost, category: "print_ship" }, { ...cost, category: "shipping_handling" }]]) {
      expect(budgetActions({ ...project, items }).map(a => a.hash)).toEqual(["budget-setup"]);
    }
    expect(budgetActions({ ...project, items: [{ ...cost, amount: "0", unitPrice: "0" }] })).toEqual([
      { label: "Update budget", hash: "update-budget" },
    ]);
    expect(budgetActions(project)[0].label).toBe("Create proposal");
  });

  it("resumes drafts, protects reserved costs and offers another proposal for the unassigned share", () => {
    const shared = { ...project, quotes: [quote] };
    expect(budgetActions(shared)[0].hash).toBe("proposal-draft");
    const sent = { ...shared, proposals: [{ partnerQuotationId: quote.id, status: "sent" }] };
    expect(budgetActions(sent)[0].label).toBe("Create another proposal");
    expect(budgetActions({ ...sent, quotes: [{ ...quote, lines: [{ ...quote.lines[0], amountCents: 10000 }] }] })[0].hash).toBe("partner-proposals");
    expect(budgetActions({ ...project, proposals: [{ status: "sent" }] })[0].hash).toBe("partner-proposals");
  });

  it("counts a paid share of a shared agreement once, including series transfers, and stops at full funding", () => {
    const shared = { ...records, receipts: [receipt], allocations: [{ receiptId: "r", groupId: "g" }],
      agreements: [{ id: "g", name: "Grant", allocationAmount: "65", currency: "USD" }] };
    const funding = buildProjectFundingOverview(shared);
    expect(fundingGap(funding, 10000)).toBe(3500);
    const covered = buildProjectFundingOverview({ ...shared, seriesTransfers: [{ net: "35", currency: "USD" }] });
    expect(budgetActions({ ...project, funding: covered }).map(a => a.hash)).toEqual(["update-budget"]);
    expect(fundingGap(buildProjectFundingOverview({ ...shared, allocations: [] }), 10000)).toBeNull();
    expect(fundingGap(buildProjectFundingOverview({ ...records, receipts: [{ ...receipt, currency: "EUR" }] }), 10000)).toBeNull();
  });

  it("uses accepted printing choices, not the cheapest option or a pending selection", () => {
    const presentation = { mode: "itemized" as const, printOptions: options, deductionBps: 0,
      perCopyUnitPrice: null, perCopyQuantity: null, publicDescription: null };
    const choice = { chosenPrintChoice: { ...options[1], totalCents: 13000 } };
    expect(projectPrice([cost], presentation, [{ ...choice, status: "accepted" }]).targetCents).toBe(13000);
    expect(projectPrice([cost], presentation, [{ ...choice, status: "sent" }]).targetCents).toBe(11000);
  });

  it("fits the remaining need including fees and pennies, and never adds print alternatives together", () => {
    const fee = { deductionBps: 1000, base: { subtotalCents: 10000, feeCents: 1000 }, options: {} };
    expect(suggestedProposalAmounts([["a", 5000], ["b", 5000]], 5500, fee, [])).toEqual({ a: "25.00", b: "25.00" });
    expect(suggestedProposalAmounts([["a", 3], ["b", 3], ["c", 3]], 2, null, [])).toEqual({ a: "0.01", c: "0.01" });
    const available = options.map(option => [option.sourceQuoteId, option.partnerAmountCents] as [string, number]);
    expect(Object.values(suggestedProposalAmounts(available, 1000, null, options))).toEqual(["10.00", "30.00"]);
    expect(suggestedProposalAmounts(available, 500, null, options)).toEqual({});
  });

  it("opens the existing request or quote instead of creating a second one", () => {
    const run = { id: "run", kind: "budget_estimate", status: "planning", review: null };
    expect(printerAction([], false)?.hash).toBe("request-printer-quote");
    expect(printerAction([run], false)?.hash).toBe("printer-requests");
    expect(printerAction([{ ...run, kind: "first_print" }], false)?.hash).toBe("print-run-run-details");
    expect(printerAction([{ ...run, review: "suggested" }], false)?.hash).toBe("print-budget-estimate");
    expect(printerAction([{ ...run, review: "estimated" }], false)).toBeNull();
    expect(printerAction([], true)).toBeNull();
  });
});
