export type BudgetAttentionSeverity = "critical" | "warning" | "info";

export type BudgetAttentionItem = {
  id:
    | "approval"
    | "funding"
    | "receivables"
    | "reconciliation"
    | "setup"
    | "proposal-answers"
    | "expected-payments"
    | "invoice"
    | "funding-review";
  severity: BudgetAttentionSeverity;
  label: string;
  value: string;
  href: `#${string}`;
};

export type BudgetAttentionSummary = {
  items: BudgetAttentionItem[];
  nextAction: { label: string; href: `#${string}` } | null;
};

export function formatBudgetMoney(cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
    }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(0)}`;
  }
}

export function buildBudgetAttentionSummary(input: {
  currency: string;
  quotationTotalCents: number;
  committedFundingCents: number;
  approvalStatus: "pending" | "approved" | "changes_requested" | "superseded" | null;
  pendingApprovalCount: number;
  overdueReceivableCount: number;
  overdueReceivableCents: number;
  reconciliationIssueCount: number;
  /** Sent proposals with no recorded partner answer. */
  proposalsWaitingCount?: number;
  oldestProposalWaitingDays?: number;
  /** Partners who agreed to a set amount with no expected payments added. */
  agreedWithoutPaymentsCount?: number;
  /** Unconfirmed amounts, unlinked receipts, or outgoing fees in the schedule. */
  fundingReviewCount?: number;
  /** The one waiting proposal, so the link can open its answer form. */
  waitingProposalId?: string | null;
  /** What the partner chose in an email, for example "Mara chose 2,000 copies in an email". */
  waitingChoice?: string | null;
  /** Expected payments due now whose invoice has not been sent. */
  invoiceDue?: { paymentId: string; amountCents: number; partnerLabel: string }[];
}): BudgetAttentionSummary {
  const items: BudgetAttentionItem[] = [];

  if (input.approvalStatus === "changes_requested") {
    items.push({
      id: "approval",
      severity: "critical",
      label: "Approval changes requested",
      value: "Revise and resubmit the quotation",
      href: "#decisions",
    });
  } else if (input.approvalStatus === "pending") {
    items.push({
      id: "approval",
      severity: "warning",
      label: "Budget approval pending",
      value: `${input.pendingApprovalCount || 1} decision${input.pendingApprovalCount === 1 ? "" : "s"} remaining`,
      href: "#decisions",
    });
  }

  const fundingRemainingCents = Math.max(
    0,
    input.quotationTotalCents - input.committedFundingCents
  );
  if (input.fundingReviewCount) {
    items.push({
      id: "funding-review",
      severity: "warning",
      label: "Review funding details",
      value: "Confirm payment amounts, receipt links, and fee direction",
      href: "#agreements-fees",
    });
  }
  if (fundingRemainingCents > 0 && !input.fundingReviewCount) {
    items.push({
      id: "funding",
      severity: "info",
      label: "Funding remaining",
      value: formatBudgetMoney(fundingRemainingCents, input.currency),
      href: "#planning",
    });
  }

  // The funding gap is wrong until an agreed amount has expected payments.
  if ((input.agreedWithoutPaymentsCount ?? 0) > 0) {
    items.push({
      id: "expected-payments",
      severity: "warning",
      label: "Partner agreed",
      value: "Add expected payments",
      href: "#partner-proposals",
    });
  }

  const invoiceDue = input.invoiceDue ?? [];
  if (invoiceDue.length > 0) {
    const [first] = invoiceDue;
    items.push({
      id: "invoice",
      severity: "warning",
      label: invoiceDue.length === 1 ? "Ready to invoice" : `${invoiceDue.length} invoices ready to send`,
      value:
        invoiceDue.length === 1
          ? `${first.partnerLabel} · ${formatBudgetMoney(first.amountCents, input.currency)}`
          : "Create and send the invoices in Payments",
      href: `#mou-payment-${first.paymentId}`,
    });
  }

  if ((input.proposalsWaitingCount ?? 0) > 0) {
    const count = input.proposalsWaitingCount ?? 0;
    const days = input.oldestProposalWaitingDays ?? 0;
    const sent = days > 0 ? `Sent ${days} day${days === 1 ? "" : "s"} ago` : "Sent today";
    items.push({
      id: "proposal-answers",
      severity: "info",
      label: `${count} proposal${count === 1 ? "" : "s"} waiting for an answer`,
      value: input.waitingChoice
        ? `${input.waitingChoice}. Record the answer.`
        : input.waitingProposalId
          ? `${sent}. Record the answer when the partner replies.`
          : `Oldest ${sent.toLowerCase()}`,
      // One waiting proposal: the link opens its answer form directly.
      href: input.waitingProposalId ? `#record-answer-${input.waitingProposalId}` : "#funding-path",
    });
  }

  if (input.overdueReceivableCount > 0 && !input.fundingReviewCount) {
    items.push({
      id: "receivables",
      severity: "critical",
      label: "Overdue expected payments",
      value: `${input.overdueReceivableCount} totaling ${formatBudgetMoney(input.overdueReceivableCents, input.currency)}`,
      href: "#cash-reconciliation",
    });
  }

  if (input.reconciliationIssueCount > 0) {
    items.push({
      id: "reconciliation",
      severity: "warning",
      label: "Reconciliation needs review",
      value: `${input.reconciliationIssueCount} issue${input.reconciliationIssueCount === 1 ? "" : "s"}`,
      href: "#cash-reconciliation",
    });
  }

  // A waiting answer is something to do; remaining funding is only a fact.
  const next =
    items.find((item) => item.severity === "critical") ??
    items.find((item) => item.severity === "warning") ??
    items.find((item) => item.id === "proposal-answers") ??
    items[0];

  return {
    items,
    nextAction: next ? { label: next.label, href: next.href } : null,
  };
}
