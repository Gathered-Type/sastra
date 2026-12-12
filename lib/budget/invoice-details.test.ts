import { beforeEach, expect, it, vi } from "vitest";
const { rows } = vi.hoisted(() => ({ rows: new Map<string, unknown[]>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", async () => {
 const { getTableName } = await import("drizzle-orm");
 return { db: { select: () => ({ from: (table: Parameters<typeof getTableName>[0]) => {
   const values = () => rows.get(getTableName(table)) ?? [];
   const query = { innerJoin: () => query, where: () => query, orderBy: () => query, limit: async () => values(), then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(values()).then(resolve) };
   return query;
 } }) } };
});
import { getMouInvoiceDetails } from "./invoice-details";
beforeEach(() => {
 rows.clear();
 rows.set("project_budget_settings", [{ partnerName: "Unrelated anchor partner", partnerId: "other" }]);
 rows.set("projects", [{ title: "Internal title" }]);
 rows.set("shared_mou_groups", [{ id: "group", name: "MoU", counterparty: "Funding organization", contactName: "Primary contact", sourceImportId: "source" }]);
 rows.set("partners", [{ name: "Funding organization", billingAddress: "Partner address" }]);
 rows.set("shared_mou_memberships", [{ projectId: "video", title: "Internal video title" }, { projectId: "articles", title: "Internal articles title" }]);
 rows.set("document_imports", [{ fundingSourceKey: "fingerprint", committedProjectIds: ["articles", "video"], extraction: { projects: [{ title: "Annotated translations of eight coastal maps" }, { title: "Three recorded map-reading lessons" }] } }]);
});
it("uses the counterparty and saved address and maps source titles by project identity", async () => {
 const result = await getMouInvoiceDetails({ projectId: "articles", sharedMouGroupId: "group", trigger: "on_signing" });
 expect(result.recipientName).toBe("Funding organization");
 expect(result.billingAddress).toBe("Partner address");
 expect(result.description).toContain("Annotated translations of eight coastal maps");
 expect(result.description).toContain("Three recorded map-reading lessons");
 expect(result.description).not.toContain("Internal");
 expect(result.recipientName).not.toContain("Primary contact");
});
it("retains the reviewed recipient and covered costs for a budget-line invoice", async () => {
 const result = await getMouInvoiceDetails({
  projectId: "project", sharedMouGroupId: null, trigger: "custom",
  publicDescription: "Funding for Example book\n- Audiobook Production",
  budgetInvoice: { requestHash: "hash", fingerprint: "review", termsHash: "terms", budgetItemIds: ["audio"], recipientName: "Audio partner", recipientEmail: "audio@example.org", recipientAddress: "Reviewed address" },
 });
 expect(result).toEqual({ recipientName: "Audio partner", billingAddress: "Reviewed address", description: "Funding for Example book\n- Audiobook Production" });
});
it("does not choose an address when counterparties are ambiguous", async () => {
 rows.set("partners", [{ billingAddress: "A" }, { billingAddress: "B" }]);
 expect((await getMouInvoiceDetails({ projectId: "articles", sharedMouGroupId: "group", trigger: "on_signing" })).billingAddress).toBe("");
});
it("falls back to current project titles for work added after source approval", async () => {
 rows.set("shared_mou_memberships", [{ projectId: "new", title: "New covered work" }]);
 expect((await getMouInvoiceDetails({ projectId: "articles", sharedMouGroupId: "group", trigger: "on_completion" })).description).toContain("New covered work");
});
it("bills the partner named by the signed agreement when Budget has none saved", async () => {
 rows.set("project_budget_settings", [{ partnerName: null, partnerId: null }]);
 rows.set("rights_items", [{ agreementType: "license_only", licenseHolderId: "holder", licenseContactId: null }]);
 rows.set("rights_holders", [{ name: "Funding organization" }]);
 rows.set("document_imports", [{ reviewed: null, extraction: { partnerOrg: "Funding organization", contactName: "Primary Contact", contactEmail: "contact@example.org" } }]);
 rows.set("partner_contacts", []);
 const result = await getMouInvoiceDetails({ projectId: "project", sharedMouGroupId: null, trigger: "custom" });
 expect(result.recipientName).toBe("Funding organization");
 expect(result.contactEmail).toBe("contact@example.org");
 expect(result.billingAddress).toBe("Partner address");
});
it("keeps Budget's saved partner and never consults the agreement", async () => {
 rows.set("project_budget_settings", [{ partnerName: "Saved partner", partnerId: null }]);
 rows.set("partners", []);
 rows.set("rights_holders", [{ name: "Funding organization" }]);
 const result = await getMouInvoiceDetails({ projectId: "project", sharedMouGroupId: null, trigger: "custom" });
 expect(result.recipientName).toBe("Saved partner");
 expect(result).not.toHaveProperty("contactEmail");
});
it("bills the organization whose agreement import set up the payments, not a different license holder", async () => {
 const committed = new Date("2026-07-05T03:00:00Z");
 rows.set("project_budget_settings", [{ partnerName: null, partnerId: null }]);
 rows.set("rights_items", [{ agreementType: "license_only", licenseHolderId: "holder", licenseContactId: null }]);
 rows.set("rights_holders", [{ name: "Publisher we license from" }]);
 rows.set("mou_payments", [{ createdAt: committed }]);
 rows.set("document_imports", [{ reviewed: null, committedAt: committed, extraction: { partnerOrg: "Funding organization", contactEmail: "contact@example.org" } }]);
 rows.set("partner_contacts", []);
 const result = await getMouInvoiceDetails({ projectId: "project", sharedMouGroupId: null, trigger: "custom" });
 expect(result.recipientName).toBe("Funding organization");
 expect(result.contactEmail).toBe("contact@example.org");
});
it.each(["no_mou", "invoice_only"])("bills the proposal partner and names the chosen option for %s", async (fundingBasis) => {
 rows.set("proposal_submissions", [{ partnerId: "quill", partnerName: "Quill Foundation", recipientName: "Mara Quill", recipientEmail: "mara@quill.example", partnerQuotationId: null }]);
 rows.set("partners", [{ name: "Quill Foundation", billingAddress: "12 Harbor Road" }]);
 const result = await getMouInvoiceDetails({ projectId: "project", sharedMouGroupId: null, trigger: "on_signing", proposalId: "proposal", fundingBasis, publicDescription: "Project funding (printing of 2,000 copies)" });
 expect(result).toMatchObject({ recipientName: "Quill Foundation", billingAddress: "12 Harbor Road", proposalContactEmail: "mara@quill.example" });
 // No MoU backs this payment, so the invoice does not mention one.
 expect(result.description).toBe("Project funding (printing of 2,000 copies).\n\nCovered work:\n- Internal title");
});

it("does not add an MoU or signing condition to a manually entered invoice-only payment", async () => {
 const result = await getMouInvoiceDetails({ projectId: "project", sharedMouGroupId: null, trigger: "on_signing", fundingBasis: "invoice_only" });
 expect(result.description).toBe("Project funding.\n\nCovered work:\n- Internal title");
});
