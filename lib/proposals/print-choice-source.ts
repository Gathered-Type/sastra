import "server-only";

import { listPartnerQuotations } from "@/lib/budget/partner-quotation-queries";
import { partnerQuotePrices } from "@/lib/budget/print-options";
import { getBudgetData } from "@/lib/budget/queries";

import { readPrintChoices, rebuildPrintChoices, type ProposalPrintChoice } from "./print-choice";

/** The printing options a proposal offered: as sent, or rebuilt for older proposals. */
export async function loadProposalPrintChoices(proposal: {
  projectId: string;
  printRunId: string | null;
  partnerQuotationId: string | null;
  printChoices: unknown;
  totalAmount: string;
}): Promise<ProposalPrintChoice[]> {
  const saved = readPrintChoices(proposal.printChoices);
  if (saved.length) return saved;
  const askedCents = Math.round(Number(proposal.totalAmount) * 100);
  if (proposal.partnerQuotationId) {
    const quotations = await listPartnerQuotations(proposal.projectId, proposal.printRunId);
    const quotation = quotations.find((quote) => quote.id === proposal.partnerQuotationId) ?? null;
    if (!quotation) return [];
    return rebuildPrintChoices({ askedCents, quotation, projectBaseCents: 0, projectOptions: [] }).choices;
  }
  const { items, presentation } = await getBudgetData(proposal.projectId, proposal.printRunId ?? undefined);
  const options = presentation?.mode === "itemized" ? presentation.printOptions ?? [] : [];
  return rebuildPrintChoices({
    askedCents,
    quotation: null,
    projectBaseCents: partnerQuotePrices(items, options).baseCents,
    projectOptions: options,
  }).choices;
}
