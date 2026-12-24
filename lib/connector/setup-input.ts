import { z } from "zod";

// Keep Unicode checks server-side. Clients may not support Unicode property
// escapes in the JSON Schema they receive during tool discovery.
export const text = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value));
export const body = z.string().trim().min(1).max(8000)
  .refine(value => !/[\u202a-\u202e\u2066-\u2069]/u.test(value) && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, "")));

const date = z.iso.date();
const count = z.number().int().positive().max(100_000_000);
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = z.number().positive().max(1_000_000_000).multipleOf(0.01);
const rate = z.number().min(0).max(100_000_000).multipleOf(0.0001);
const person = text(200).describe("Active teammate ID from find_teammates. Omit for yourself.");
const description = text(200);
const contact = z.strictObject({ name: description, email: z.email().max(254).optional(), phone: text(50).optional() });
const period = z.enum(["annual", "quarterly", "monthly"]);
export const slot = z.enum(["license", "mou"]);

const agreement = z.strictObject({
  slot: slot.describe("Where this document belongs in Rights & MOUs."),
  number: text(120).optional().describe("Reference number to append to the rights notes."),
  publisher: description.optional().describe("Counterparty on this document. Funding partner is separate."),
  contact: contact.optional(),
  status: z.enum(["in_progress", "signed"]).optional().describe("Signed requires all signatures and signedDate. Leave unknown status unchanged."),
  signedDate: date.optional(), signatureEvidence: text(500).optional().describe("Required for signed status. Identify the signatures or explicit user confirmation."),
  effectiveDate: date.optional(), expiresDate: date.optional(), completeByDate: date.optional(),
  agreementType: z.enum(["license_only", "mou_only", "mou_plus_license"]).optional(),
  commercialGranted: z.boolean().optional(), mouCommercial: z.boolean().optional(),
  formatPrint: z.boolean().optional(), formatEbook: z.boolean().optional(),
  formatAudio: z.boolean().optional(), formatVideo: z.boolean().optional(),
  territory: text(500).optional(), maxCopies: count.optional(), copyrightHolder: description.optional(),
  copyrightNotice: body.optional(), notes: body.optional().describe("Append only. Include unconfirmed terms here."),
  termMonths: count.max(1200).optional(), autoRenews: z.boolean().optional(),
  renewalMonths: count.max(120).optional(), renewalNoticeDays: z.number().int().min(0).max(365).optional(),
  renewalLeadDays: z.number().int().min(0).max(365).optional(), renewalAssigneeId: person.optional(),
  fee: z.strictObject({
    amount, currency, dueDate: date, recurs: z.boolean(), assigneeId: person.optional(),
  }).optional().describe("Confirmed license fee payable only. Never infer from an estimate, advance budget or payment evidence."),
});

const obligation = z.strictObject({
  label: description, text: body.max(4000).describe("Exact agreement wording."),
  clauseRef: text(20).optional(),
  kind: z.enum(["attribution", "copyright_notice", "artwork_approval", "analytics_report",
    "format_restriction", "territory_restriction", "sample_delivery", "other"]),
  cadence: z.enum(["per_episode", "per_artwork", "monthly", "quarterly", "annual", "standing", "on_publish"]),
  firstDueDate: date.optional().describe("First confirmed due date for a recurring report."), assigneeId: person.optional(),
});

const line = z.strictObject({
  lineId: z.uuid().optional().describe("Existing main budget line ID from get_project_setup. Omit only for a new line."),
  label: description.optional(), unit: z.enum(["words", "pages", "cover", "project", "flat"]).optional(),
  group: z.enum(["book_publishing", "additional_media"]).optional(),
  category: z.enum(["translation", "proofreading", "editing", "cover_design", "typesetting", "project_management",
    "audiobook", "video_series", "custom"]).optional(),
  quantity: amount.optional(), unitPrice: rate.optional().describe("Internal cost per unit."),
  partnerUnitPrice: rate.optional().describe("Separate partner rate. Required for new lines."),
  partnerLabel: description.optional(), partnerVisible: z.boolean().optional(), notes: text(1000).optional(),
});
const budget = z.strictObject({
  currency: currency.describe("Match the project currency. No implicit currency conversion."),
  wordCount: count.optional(), wordsPerPage: count.optional(), sourcePageCount: count.optional(),
  workDescription: body.optional().describe("State what the partner covers, the amount and any limits. Use concise sentences and preserve uncertainty about payment."),
  partner: z.strictObject({ name: description, contact: contact.optional() }).optional(),
  lines: z.array(line).min(1).max(30).optional(),
  expectedPayments: z.array(z.strictObject({
    amount, trigger: z.enum(["on_signing", "on_completion", "on_52_episodes", "custom"]),
    fundingBasis: z.enum(["mou", "no_mou", "invoice_only"]),
    dueDate: date.optional().describe("Scheduled date or earliest invoice date for a shared MoU."),
    paymentDueDate: date.optional().describe("Separate payment deadline, if specified."),
    partnerName: description.optional(), notes: text(500).optional(), publicDescription: text(500).optional(),
    deliveryRequirements: z.array(text(300)).min(1).max(10).optional(), invoiceAssigneeId: person.optional(),
  })).min(1).max(12).optional().describe("New confirmed promises only. For a shared MoU supply sharedMou and one schedule for the whole agreement. Never receipts."),
});
const royalties = z.strictObject({
  percentage: z.number().min(0).max(100).multipleOf(0.01).optional(),
  recipientEmail: z.email().max(254).optional(), frequency: period.optional(),
  dueMonth: z.number().int().min(1).max(12).optional(), dueDay: z.number().int().min(1).max(31).optional(),
  amount: amount.optional(), currency: currency.optional(), assigneeId: person.optional(),
}).describe("Enable royalties. Only supply a fixed amount if explicitly payable each period.");

export const setupFields = {
  source: text(500).optional().describe("Use a short filename, clause or sender and date. Omit URLs, account IDs and repeated project titles."),
  details: z.strictObject({
    description: body.optional(), startDate: date.optional(), dueDate: date.optional(),
    targetLanguageTitle: description.optional(), sourceLanguage: text(100).optional(), targetLanguage: text(100).optional(),
    estimatedDurationMonths: count.max(1200).optional(), mouRequired: z.boolean().optional(),
  }).optional(),
  agreement: agreement.optional(), obligations: z.array(obligation).min(1).max(12).optional(),
  budget: budget.optional(), royalties: royalties.optional(),
  sharedMou: z.strictObject({
    name: description, total: amount,
    allocations: z.array(z.strictObject({ project: description, amount })).min(2).max(30),
  }).optional().describe("One signed funding MoU across multiple existing projects. Use project identifiers, include this project and reconcile both allocations and budget.expectedPayments to the total."),
  tasks: z.array(z.strictObject({
    title: description, description: body.optional(), dueDate: date.optional(), isMilestone: z.boolean().optional(),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(), assigneeId: person.optional(),
  })).min(1).max(15).optional(),
  existingProjectFileId: z.uuid().optional().describe("Also link a file already in this project's Files to agreement.slot."),
};
