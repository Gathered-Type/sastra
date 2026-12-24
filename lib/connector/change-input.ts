import { z } from "zod";
import { body, text } from "./setup-input";

const id = z.uuid();
const date = z.iso.date();
const person = text(200).describe("ID from find_teammates.");
const project = text(200).describe("Project identifier from find_projects.");
const title = text(200);
const email = z.email().max(254);
const currency = z.string().regex(/^[A-Z]{3}$/);
const amount = z.number().positive().max(1_000_000_000).multipleOf(0.01);
const evidence = text(500).describe("Reference for a confirmed receipt or payment. Never use an estimate or a promise.");
const cc = z.array(email).max(10).optional();
const kind = z.enum(["book", "article", "podcast", "video_series", "other"]);

export const workChange = z.strictObject({ project, change: z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("rename_project"), title }),
  z.strictObject({ type: z.literal("schedule_project"), startDate: date.nullable(), estimatedDurationMonths: z.number().int().min(1).max(120).nullable() }),
  z.strictObject({ type: z.literal("project_due_date"), dueDate: date.nullable() }),
  z.strictObject({ type: z.literal("create_episodes"), count: z.number().int().min(1).max(500), prefix: text(60).optional() }),
  z.strictObject({ type: z.literal("rename_episode"), episodeId: id, title }),
  z.strictObject({ type: z.literal("episode_schedule"), episodeId: id, date: date.nullable() }),
  z.strictObject({ type: z.literal("episode_status"), episodeId: id, status: z.enum(["draft", "scheduled", "published"]) }),
  z.strictObject({ type: z.literal("episode_owner"), episodeId: id, memberId: person.nullable() }),
  z.strictObject({ type: z.literal("project_type"), kind }),
  z.strictObject({ type: z.literal("project_status"), status: z.enum(["proposal","planning","active","on_hold","completed"]) }),
  z.strictObject({ type: z.literal("post_update"), body }),
  z.strictObject({ type: z.literal("add_member"), memberId: person, roleId: id }),
  z.strictObject({ type: z.literal("remove_role"), membershipId: id }),
  z.strictObject({ type: z.literal("schedule_phase"), phaseId: id, startDate: date, dueDate: date }),
  z.strictObject({ type: z.literal("comment"), taskId: id, body }),
  z.strictObject({ type: z.literal("log_time"), taskId: id, minutes: z.number().int().min(1).max(1440),
    startedAt: z.iso.datetime({ offset: true }), note: text(500).optional() }),
  z.strictObject({ type: z.literal("move_task"), taskId: id, destination: project }),
  z.strictObject({ type: z.literal("remove_task"), taskId: id }),
  z.strictObject({ type: z.literal("next_up"), taskId: id, enabled: z.boolean() }),
  z.strictObject({ type: z.literal("replace_dependencies"), taskId: id, dependsOnIds: z.array(id).max(30) }),
  z.strictObject({ type: z.literal("recurring_task"), title, description: body.optional(), assigneeId: person.optional(),
    frequency: z.enum(["weekly", "monthly", "quarterly", "annual"]), anchorDate: date, endDate: date.optional() }),
  z.strictObject({ type: z.literal("set_recurring_active"), ruleId: id, active: z.boolean() }),
]) });

const printSpec = {
  title, quantityTarget: z.number().int().positive().max(100000000),
  requestedQuantities: z.array(z.number().int().positive().max(100000000)).max(12).optional(),
  trimWidthIn: z.number().min(1).max(20).optional(), trimHeightIn: z.number().min(1).max(20).optional(),
  quotedTextPages: z.number().int().positive().max(100000).optional(),
  coverPages: z.number().int().min(0).max(1000).optional(),
  textPaper: text(500).optional(), coverPaper: text(500).optional(), binding: text(300).optional(),
  deliveryLocation: title.optional(), campaignStartDate: date.optional(), campaignDueDate: date.optional(),
  fundingGoal: amount.optional(), fundingCurrency: currency.optional(), notes: text(2000).optional(),
};
export const financeChange = z.strictObject({ project, change: z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("seed_budget") }),
  z.strictObject({ type: z.literal("create_book_series"), name: text(120) }),
  z.strictObject({ type: z.literal("series_goal"), seriesId: id, scope: text(500), goal: amount, currency,
    estimatedCost: amount, otherFunding: amount.optional(), coverageNote: text(500).optional() }),
  z.strictObject({ type: z.literal("shared_installment"), paymentId: id, dueDate: date.nullable(), invoiceAssigneeId: person,
    notes: text(500).optional() }),
  z.strictObject({ type: z.literal("create_sponsorship"), title, recipientName: title, recipientEmail: email.optional(),
    recipientAddress: text(1000).optional(), currency, dueDate: date.optional(),
    lines: z.array(z.strictObject({ project, description: text(500), quantity: z.number().int().positive().max(1000000), unitPrice: amount })).min(1).max(30) }),
  z.strictObject({ type: z.literal("invoice_sponsorship"), sponsorshipId: id }),
  z.strictObject({ type: z.literal("sponsorship_receipt"), sponsorshipId: id, invoiceId: id, amount, actualNetAmount: amount, receivedDate: date, evidence }),
  z.strictObject({ type: z.literal("reset_rate"), lineId: id }),
  z.strictObject({ type: z.literal("remove_cost"), lineId: id }),
  z.strictObject({ type: z.literal("invoice_costs"), budgetItemIds: z.array(id).min(1).max(50),
    amount: amount.optional(), recipientEmail: email.optional(), recipientName: title.optional(),
    recipientAddress: text(1000).optional(), dueDate: date.optional() }),
  z.strictObject({ type: z.literal("request_invoice"), paymentId: id }),
  z.strictObject({ type: z.literal("generate_invoice"), paymentId: id, description: text(1000).optional() }),
  z.strictObject({ type: z.literal("record_invoice_sent"), invoiceId: id, sentOn: date, recipientEmail: email, evidence }),
  z.strictObject({ type: z.literal("record_receipt"), receivedDate: date, amount, currency, source: title, evidence,
    actualNetAmount: amount.optional() }),
  z.strictObject({ type: z.literal("receive_installment"), paymentId: id, receivedDate: date, actualNetAmount: amount.optional(), evidence }),
  z.strictObject({ type: z.literal("mark_paid"), ledger: z.enum(["license_fee","royalty","printing"]), paymentId: id, evidence }),
  z.strictObject({ type: z.literal("set_obligation_active"), obligationId: id, active: z.boolean() }),
  z.strictObject({ type: z.literal("print_funding"), status: z.enum(["not_assessed","no_funding","seeking_funding","partially_funded","funded","not_required"]) }),
  z.strictObject({ type: z.literal("create_print_run"), kind: z.enum(["first_print","reprint","budget_estimate"]), ...printSpec }),
  z.strictObject({ type: z.literal("import_printer_quote"), runId: id, quoteText: body }),
  z.strictObject({ type: z.literal("review_quote"), quoteId: id, decision: z.enum(["accept","reject","reopen","add_to_budget"]) }),
  z.strictObject({ type: z.literal("schedule_print_payment"), runId: id, amount, currency, dueDate: date,
    kind: z.enum(["deposit","final","full","custom"]), notes: text(1000).optional() }),
  z.strictObject({ type: z.literal("save_partner"), name: title, website: text(300).optional(), billingAddress: text(1000).optional(),
    contact: z.strictObject({ firstName: text(120), lastName: text(120).optional(), email, phone: text(60).optional() }).optional() }),
  z.strictObject({ type: z.literal("save_publisher"), name: title, website: text(300).optional() }),
  z.strictObject({ type: z.literal("add_partner_contact"), partnerId: id, firstName: text(120), lastName: text(120).optional(),
    email, role: text(120).optional(), phone: text(60).optional() }),
  z.strictObject({ type: z.literal("add_publisher_contact"), holderId: id, name: title, email, role: text(120).optional(), phone: text(60).optional() }),
]) });

export const communicationChange = z.strictObject({ change: z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("thread_status"), threadId: id, status: z.enum(["open","waiting","done"]) }),
  z.strictObject({ type: z.literal("assign_thread"), threadId: id, assigneeId: person.nullable() }),
  z.strictObject({ type: z.literal("link_thread"), threadId: id, project, linked: z.boolean() }),
  z.strictObject({ type: z.literal("pin_message"), messageId: id, pinned: z.boolean() }),
]) });

export const wikiChange = z.strictObject({ change: z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("add_term"), term: text(60).min(2) }),
  z.strictObject({ type: z.literal("replace_aliases"), termId: id, aliases: z.array(text(60).min(2)).max(10) }),
  z.strictObject({ type: z.literal("remove_term"), termId: id }),
  z.strictObject({ type: z.literal("create_subject"), title, description: text(500).optional() }),
  z.strictObject({ type: z.literal("create_page"), subjectId: id, title }),
  z.strictObject({ type: z.literal("append_to_draft"), pageId: id, body }),
  z.strictObject({ type: z.literal("publish_page"), pageId: id }),
  z.strictObject({ type: z.literal("trash_page"), pageId: id }),
]) });

export const invoiceEmail = z.strictObject({ project, invoiceId: id, recipientEmail: email, ccEmails: cc, subject: title, body });
