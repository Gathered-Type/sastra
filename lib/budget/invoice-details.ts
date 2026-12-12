import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { documentImports, partners, projectBudgetSettings, projectPartnerQuotations, projects, proposalSubmissions, sharedMouGroups, sharedMouMemberships } from "@/lib/db/schema";
import { resolveAgreementFundingPartner } from "./funding-partner";
import { describeInvoiceWork } from "./invoice-description";
import type { BudgetInvoiceSnapshot } from "./line-invoice";

/**
 * Who an expected payment's invoice is billed to, and what it says it covers.
 * `contactEmail` is set only when the partner comes from the signed agreement
 * because Budget has none saved; callers use it to address the invoice email.
 */
export async function getMouInvoiceDetails(input: { projectId: string; sharedMouGroupId: string | null; trigger: string; publicDescription?: string | null; budgetInvoice?: BudgetInvoiceSnapshot | null; proposalId?: string | null; fundingBasis?: string | null }): Promise<{ recipientName: string | null; billingAddress: string; description: string; contactEmail?: string | null; proposalContactEmail?: string | null }> {
  if (input.budgetInvoice && !input.sharedMouGroupId) {
    return {
      recipientName: input.budgetInvoice.recipientName,
      billingAddress: input.budgetInvoice.recipientAddress,
      description: input.publicDescription || "Project funding",
    };
  }
  if (input.proposalId && !input.sharedMouGroupId) {
    const details = await proposalInvoiceDetails({ ...input, proposalId: input.proposalId });
    if (details) return details;
  }
  const [[budget], [project], groups] = await Promise.all([
    db.select().from(projectBudgetSettings).where(eq(projectBudgetSettings.projectId, input.projectId)).limit(1),
    db.select({ title: projects.title }).from(projects).where(eq(projects.id, input.projectId)).limit(1),
    input.sharedMouGroupId ? db.select().from(sharedMouGroups).where(eq(sharedMouGroups.id, input.sharedMouGroupId)).limit(1) : Promise.resolve([]),
  ]);
  const group = groups[0];
  // Budget's saved partner wins. Without one, bill the partner named by the
  // signed agreement, the same party the Budget page shows.
  const agreementPartner = !group && !budget?.partnerName?.trim()
    ? await resolveAgreementFundingPartner(input.projectId)
    : null;
  const name = group ? group.counterparty?.trim() || null : budget?.partnerName?.trim() || agreementPartner?.partnerName || null;
  // Shared agreements match their counterparty, never an unrelated anchor project's partner.
  const matches = !group && budget?.partnerId
    ? await db.select().from(partners).where(eq(partners.id, budget.partnerId)).limit(1)
    : name ? await db.select().from(partners).where(sql`lower(trim(${partners.name})) = lower(trim(${name}))`).limit(2) : [];
  const partner = matches.length === 1 ? matches[0] : null;
  const members = group ? await db.select({ projectId: projects.id, title: projects.title }).from(sharedMouMemberships)
    .innerJoin(projects, eq(projects.id, sharedMouMemberships.projectId))
    .where(and(eq(sharedMouMemberships.groupId, group.id), eq(sharedMouMemberships.active, true))) : [];
  const [source] = group?.sourceImportId ? await db.select().from(documentImports).where(eq(documentImports.id, group.sourceImportId)).limit(1) : [];
  const extraction = source?.reviewed ?? source?.extraction;
  const works = members.length ? members.map((member) => {
    const index = source?.fundingSourceKey ? source.committedProjectIds?.indexOf(member.projectId) ?? -1 : -1;
    return index >= 0 ? extraction?.projects[index]?.title || member.title : member.title;
  }) : [project?.title ?? "Project funding"];
  return {
    recipientName: group ? name : partner?.name || name,
    billingAddress: partner?.billingAddress ?? "",
    ...(agreementPartner ? { contactEmail: agreementPartner.partnerContactEmail } : {}),
    description: describeInvoiceWork({
      trigger: input.trigger,
      agreement: group?.name || (input.fundingBasis === "no_mou" || input.fundingBasis === "invoice_only" ? null : "the MoU"),
      works,
      fallback: input.publicDescription,
      lead: !group && input.fundingBasis === "invoice_only" && input.trigger === "on_signing" ? input.publicDescription || "Project funding" : null,
    }),
  };
}

/**
 * A payment that came from a proposal bills the partner that proposal went
 * to, which may differ from Budget's default partner when several partners
 * share the project. Its description already names what was agreed, for
 * example "Project funding (printing of 2,000 copies)".
 */
async function proposalInvoiceDetails(input: { projectId: string; proposalId: string; trigger: string; publicDescription?: string | null; fundingBasis?: string | null }) {
  const [[proposal], [project]] = await Promise.all([
    db.select({
      partnerId: proposalSubmissions.partnerId,
      partnerName: proposalSubmissions.partnerName,
      recipientName: proposalSubmissions.recipientName,
      recipientEmail: proposalSubmissions.recipientEmail,
      partnerQuotationId: proposalSubmissions.partnerQuotationId,
    }).from(proposalSubmissions).where(eq(proposalSubmissions.id, input.proposalId)).limit(1),
    db.select({ title: projects.title }).from(projects).where(eq(projects.id, input.projectId)).limit(1),
  ]);
  if (!proposal) return null;
  const [quotation] = proposal.partnerQuotationId
    ? await db.select({ partnerId: projectPartnerQuotations.partnerId, partnerName: projectPartnerQuotations.partnerName })
      .from(projectPartnerQuotations).where(eq(projectPartnerQuotations.id, proposal.partnerQuotationId)).limit(1)
    : [];
  const partnerId = proposal.partnerId ?? quotation?.partnerId ?? null;
  const name = proposal.partnerName?.trim() || quotation?.partnerName?.trim() || null;
  const matches = partnerId
    ? await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1)
    : name ? await db.select().from(partners).where(sql`lower(trim(${partners.name})) = lower(trim(${name}))`).limit(2) : [];
  const partner = matches.length === 1 ? matches[0] : null;
  return {
    recipientName: partner?.name || name || proposal.recipientName?.trim() || null,
    billingAddress: partner?.billingAddress ?? "",
    proposalContactEmail: proposal.recipientEmail,
    description: describeInvoiceWork({
      trigger: input.trigger,
      agreement: input.fundingBasis === "mou" ? "the MoU" : null,
      works: [project?.title ?? "Project funding"],
      lead: input.publicDescription || (input.fundingBasis === "invoice_only" && input.trigger === "on_signing" ? "Project funding" : null),
    }),
  };
}
