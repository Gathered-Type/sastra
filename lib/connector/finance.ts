import "server-only";

import { and, eq, ilike, isNull, or } from "drizzle-orm";
import type { z } from "zod";
import * as budget from "@/lib/budget/actions";
import { rateForCategory, STANDARD_LINES, lineAmount, lineQuantity } from "@/lib/budget/compute";
import { getMouInvoiceDetails } from "@/lib/budget/invoice-details";
import { getProjectBudget } from "@/lib/budget/queries";
import { createBudgetLineInvoice } from "@/lib/budget/line-invoice-actions";
import { planBudgetLineInvoice } from "@/lib/budget/line-invoice";
import { db } from "@/lib/db";
import { fundingReceipts, invoices, licenseFeePayments, licenseObligations, mouPayments, printPayments,
  printQuotes, printRuns, projects, rightsHolders, royaltyPayments, sharedMouMemberships } from "@/lib/db/schema";
import { escapeLikePattern } from "@/lib/tasks/search";
import { createBookSeries, saveSeriesBookPlan } from "@/lib/book-series/actions";
import { updateSharedMouPayment } from "@/lib/agreements/actions";
import { getWorkspaceSettings, getInvoiceIssuerSnapshot } from "@/lib/workspace/queries";
import { bookSeries, bookSeriesBooks, partners, partnerContacts, rightsContacts, sponsorships, sponsorshipLines, sponsorshipReceipts } from "@/lib/db/schema";
import { createSponsorship, generateSponsorshipInvoice, recordSponsorshipReceipt } from "@/lib/sponsorships/actions";
import { decimalAmount, sponsorshipTotalCents } from "@/lib/sponsorships/compute";
import { requireWorkspaceModule } from "@/lib/workspace/module-guard";
import { getCorrespondenceAddress } from "@/lib/gmail/config";
import { toggleObligationActive } from "@/lib/obligations/actions";
import { addPartnerContact, createPartner } from "@/lib/partners/actions";
import * as printing from "@/lib/print/actions";
import { updateProjectPrintFunding } from "@/lib/projects/actions";
import { createContact, createHolder, markLicenseFeePaid } from "@/lib/rights/actions";
import { projectSetupState } from "./setup-state";
import { RequestError } from "./operations";
import type { financeChange, invoiceEmail } from "./change-input";
import { describe, showPerson, requireRow, resolveProject, type Approved, type Review } from "./change-review";

export async function findContacts({ query, offset = 0 }: { query: string; offset?: number }) {
  const pattern = "%" + escapeLikePattern(query) + "%";
  const [funders, publishers] = await Promise.all([
    db.select({ partnerId: partners.id, organization: partners.name, website: partners.website, address: partners.billingAddress,
      contactId: partnerContacts.id, firstName: partnerContacts.firstName, lastName: partnerContacts.lastName,
      email: partnerContacts.email, phone: partnerContacts.phone, role: partnerContacts.role, primary: partnerContacts.isPrimary })
      .from(partners).leftJoin(partnerContacts, eq(partnerContacts.partnerId, partners.id))
      .where(or(ilike(partners.name, pattern), ilike(partnerContacts.firstName, pattern),
        ilike(partnerContacts.lastName, pattern), ilike(partnerContacts.email, pattern)))
      .orderBy(partners.name, partners.id, partnerContacts.id).limit(25).offset(offset),
    db.select({ holderId: rightsHolders.id, organization: rightsHolders.name, website: rightsHolders.website,
      contactId: rightsContacts.id, name: rightsContacts.name, email: rightsContacts.email,
      phone: rightsContacts.phone, role: rightsContacts.role }).from(rightsHolders)
      .leftJoin(rightsContacts, eq(rightsContacts.holderId, rightsHolders.id))
      .where(or(ilike(rightsHolders.name, pattern), ilike(rightsContacts.name, pattern), ilike(rightsContacts.email, pattern)))
      .orderBy(rightsHolders.name, rightsHolders.id, rightsContacts.id).limit(25).offset(offset),
  ]);
  return { partners: funders, publishers };
}

const invoiceFields = { id: invoices.id, number: invoices.invoiceNumber, recipient: invoices.recipientName,
  email: invoices.recipientEmail, amount: invoices.amount, currency: invoices.currency, status: invoices.status,
  paymentId: invoices.mouPaymentId, dueDate: invoices.dueDate, description: invoices.description };

export async function financeRecords(slug: string, sponsorshipsEnabled: boolean) {
  const { id } = await resolveProject(slug);
  const [runs, quotes, printing, bills, receipts] = await Promise.all([
    db.select({ id: printRuns.id, title: printRuns.title, kind: printRuns.kind, status: printRuns.status,
      quantity: printRuns.quantityTarget, dueDate: printRuns.campaignDueDate }).from(printRuns).where(eq(printRuns.projectId, id)),
    db.select({ id: printQuotes.id, runId: printQuotes.runId, status: printQuotes.reviewStatus, accepted: printQuotes.acceptedAt,
      title: printQuotes.title, quantity: printQuotes.quantityCps, total: printQuotes.totalAmount, currency: printQuotes.currency,
      flags: printQuotes.reviewFlags }).from(printQuotes).where(eq(printQuotes.projectId, id)),
    db.select({ id: printPayments.id, runId: printPayments.runId, kind: printPayments.kind, amount: printPayments.amount,
      currency: printPayments.currency, dueDate: printPayments.dueDate, paidAt: printPayments.paidAt, status: printPayments.status })
      .from(printPayments).where(eq(printPayments.projectId, id)),
    db.select(invoiceFields).from(invoices).where(and(eq(invoices.projectId, id), isNull(invoices.sponsorshipId))),
    db.select({ amount: fundingReceipts.amount, currency: fundingReceipts.currency, receivedDate: fundingReceipts.receivedDate,
      net: fundingReceipts.actualNetAmount }).from(fundingReceipts).where(eq(fundingReceipts.projectId, id)),
  ]);
  const sponsorship = sponsorshipsEnabled ? await db.select({ id: sponsorships.id, title: sponsorships.title,
    status: sponsorships.status, recipient: sponsorships.recipientName, currency: sponsorships.currency,
    description: sponsorshipLines.description, quantity: sponsorshipLines.quantity, price: sponsorshipLines.unitPrice,
    invoiceId: invoices.id, invoiceNumber: invoices.invoiceNumber }).from(sponsorshipLines)
    .innerJoin(sponsorships, eq(sponsorships.id, sponsorshipLines.sponsorshipId))
    .leftJoin(invoices, and(eq(invoices.sponsorshipId, sponsorships.id), isNull(invoices.voidedAt)))
    .where(eq(sponsorshipLines.projectId, id)) : [];
  const series = await db.select({ id: bookSeries.id, name: bookSeries.name, currency: bookSeries.currency,
    status: bookSeries.status, membershipId: bookSeriesBooks.id, goal: bookSeriesBooks.goal, scope: bookSeriesBooks.scope })
    .from(bookSeries).leftJoin(bookSeriesBooks, and(eq(bookSeriesBooks.seriesId, bookSeries.id),
      eq(bookSeriesBooks.projectId, id), eq(bookSeriesBooks.status, "active")))
    .where(eq(bookSeries.status, "open")).orderBy(bookSeries.name).limit(100);
  return { runs, quotes, printing, invoices: bills, receipts, sponsorship, series };
}

async function invoiceTarget(projectId: string, id: string, review: Review) {
  const [invoice] = await db.select({ ...invoiceFields, source: invoices.sourceFileId, pdf: invoices.renderedFileId })
    .from(invoices).where(and(eq(invoices.projectId, projectId), eq(invoices.id, id), isNull(invoices.sponsorshipId)));
  if (!invoice || invoice.status !== "issued") throw new RequestError("Choose an issued invoice that hasn't been sent.");
  review.track(invoice);
  review.show("Invoice", [invoice.number, invoice.recipient, invoice.currency + " " + invoice.amount, invoice.description].join("\n"));
  return invoice;
}

export async function prepareInvoiceEmail(input: z.infer<typeof invoiceEmail>, review: Review): Promise<Approved> {
  const project = await resolveProject(input.project, review);
  const invoice = await invoiceTarget(project.id, input.invoiceId, review);
  const reviewedFileId = requireRow(invoice.source ?? invoice.pdf);
  review.show("From", requireRow(await getCorrespondenceAddress()));
  review.show("Attachment", "Invoice PDF · " + reviewedFileId);
  review.show("To", input.recipientEmail);
  if (input.ccEmails?.length) review.show("Cc", input.ccEmails.join(", "));
  review.show("Subject", input.subject);
  review.show("Message", input.body);
  if (invoice.paymentId) {
    const [p] = await db.select({ evidence: mouPayments.deliveryEvidence }).from(mouPayments).where(eq(mouPayments.id, invoice.paymentId));
    if (p?.evidence?.length) throw new RequestError("Use the invoice review in Sastra to check the additional evidence files.");
  }
  return () => budget.sendInvoiceEmail(invoice.id, { ...input, confirmed: true, reviewedFileId });
}

export async function prepareFinance(input: z.infer<typeof financeChange>, review: Review): Promise<Approved> {
  const project = await resolveProject(input.project, review);
  const { id } = project;
  const c = input.change;
  describe(c, review);
  if (c.type === "invoice_costs" || c.type === "generate_invoice" || c.type === "invoice_sponsorship") {
    const issuer = getInvoiceIssuerSnapshot(await getWorkspaceSettings());
    const name = issuer.legalName?.trim() || issuer.orgName?.trim();
    if (!name || !issuer.contactEmail?.trim() ||
        !(issuer.paymentInstructions?.trim() || issuer.invoicePaymentDetails?.fields.some(field => field.value.trim()))) {
      throw new RequestError("Complete the issuer name, public contact email and payment instructions in Workspace settings first.");
    }
    review.track(issuer);
    review.show("Issuer", name + " · " + issuer.contactEmail);
  }
  if ("runId" in c) {
    const [run] = await db.select().from(printRuns).where(and(eq(printRuns.id, c.runId), eq(printRuns.projectId, id)));
    review.show("Print run", requireRow(run).title);
    review.track(run);
  }
  switch (c.type) {
    case "create_book_series":
    case "series_goal": {
      const [current] = await db.select().from(bookSeriesBooks)
        .where(and(eq(bookSeriesBooks.projectId, id), eq(bookSeriesBooks.status, "active")));
      if (project.kind !== "book" || (current && (c.type === "create_book_series" || c.seriesId !== current.seriesId))) {
        throw new RequestError("Choose a book without another active series.");
      }
      if (c.type === "create_book_series") {
        review.show("Opening currency", (await getWorkspaceSettings()).defaultCurrency);
        return requestId => createBookSeries({ requestId, name: c.name, projectId: id });
      }
      const [series] = await db.select().from(bookSeries).where(eq(bookSeries.id, c.seriesId));
      if (!series || series.status !== "open" || series.currency !== c.currency || current?.costLines.length) {
        throw new RequestError("Choose an open series in the same currency. Manage goals tied to cost lines in Sastra.");
      }
      if (Math.round(c.goal * 100) + Math.round((c.otherFunding ?? 0) * 100) > Math.round(c.estimatedCost * 100)) {
        throw new RequestError("The goal exceeds the unfunded estimate.");
      }
      review.track([series, current]);
      review.show("Series", series.name + (current ? " · Replace the current goal and estimate" : " · Add this book"));
      if (current) review.show("Previous plan", [current.scope, current.goal, current.estimatedCost, current.otherFunding, current.coverageNote].join(" · "));
      return () => saveSeriesBookPlan({ bookId: current?.id, projectId: id, seriesId: series.id, scope: c.scope,
        goalCents: Math.round(c.goal * 100), estimatedCostCents: Math.round(c.estimatedCost * 100),
        otherFundingCents: Math.round((c.otherFunding ?? 0) * 100), coverageNote: c.coverageNote ?? "", lineIds: [] });
    }
    case "shared_installment": {
      const [payment] = await db.select().from(mouPayments).where(and(eq(mouPayments.id, c.paymentId), eq(mouPayments.projectId, id)));
      if (!payment?.sharedMouGroupId || payment.paidAt) throw new RequestError("Choose an unpaid shared MoU installment on its billing project.");
      review.track(payment);
      review.show("Shared installment", [payment.partnerName, payment.trigger, payment.currency + " " + payment.amount,
        payment.dueDate, payment.notes, "Updates all linked books."].filter(Boolean).join(" · "));
      await showPerson(c.invoiceAssigneeId, review);
      return () => updateSharedMouPayment({ ...c, notes: c.notes ?? payment.notes ?? "" });
    }
    case "create_sponsorship": {
      const workspace = await requireWorkspaceModule("sponsorships");
      const lines = await Promise.all(c.lines.map(async l => {
        const book = await resolveProject(l.project);
        if (book.kind !== "book") throw new RequestError("Choose books for sponsorship lines.");
        return { projectId: book.id, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice.toFixed(2) };
      }));
      if (!lines.some(l => l.projectId === id)) throw new RequestError("Include the selected book.");
      review.track(lines);
      review.show("Sponsorship draft", c.currency + " " + decimalAmount(sponsorshipTotalCents(lines)) +
        " · Deduction " + workspace.defaultFundingDeductionBps / 100 + "%. Save the sponsor in the partner directory.");
      return key => createSponsorship(key, { ...c, lines, recipientEmail: c.recipientEmail ?? "", recipientAddress: c.recipientAddress ?? "",
        partnerId: null, dueDate: c.dueDate ?? "", notes: "" });
    }
    case "invoice_sponsorship": case "sponsorship_receipt": {
      await requireWorkspaceModule("sponsorships");
      const [sponsor] = await db.select().from(sponsorships).where(eq(sponsorships.id, c.sponsorshipId));
      const lines = await db.select().from(sponsorshipLines).where(eq(sponsorshipLines.sponsorshipId, c.sponsorshipId)).orderBy(sponsorshipLines.id);
      if (!sponsor || !lines.some(l => l.projectId === id)) throw new RequestError("Choose a sponsorship covering this book.");
      review.track([sponsor, lines]);
      review.show("Sponsorship", [sponsor.title, sponsor.recipientName, sponsor.recipientEmail, sponsor.recipientAddress,
        sponsor.currency + " " + decimalAmount(sponsorshipTotalCents(lines)), ...lines.map(l => l.description + " · " + l.quantity + " × " + l.unitPrice)].filter(Boolean).join("\n"));
      if (c.type === "invoice_sponsorship") return () => generateSponsorshipInvoice(sponsor.id, sponsor.version);
      const [invoice] = await db.select(invoiceFields).from(invoices).where(and(eq(invoices.id, c.invoiceId), eq(invoices.sponsorshipId, sponsor.id)));
      const received = await db.select({ id: sponsorshipReceipts.id, amount: sponsorshipReceipts.amount, date: sponsorshipReceipts.receivedDate })
        .from(sponsorshipReceipts).where(and(eq(sponsorshipReceipts.sponsorshipId, sponsor.id), isNull(sponsorshipReceipts.reversedAt))).orderBy(sponsorshipReceipts.id);
      if (received.some(r => r.date === c.receivedDate && Number(r.amount) === c.amount)) throw new RequestError("Check the matching receipt.");
      review.track([requireRow(invoice), received]);
      review.show("Invoice", invoice.number + " · Record funding across the sponsored titles.");
      return key => recordSponsorshipReceipt(sponsor.id, { id: key, invoiceId: c.invoiceId, amount: c.amount.toFixed(2),
        actualNetAmount: c.actualNetAmount.toFixed(2), note: c.evidence, receivedDate: c.receivedDate });
    }
    case "seed_budget": case "reset_rate": case "remove_cost": case "invoice_costs": {
      const state = await projectSetupState(input.project);
      const settings = requireRow(state.budget);
      review.track([settings, state.lines, state.languageExpansionFactor]);
      if (c.type === "seed_budget") {
        if (state.lines.some(l => l.category !== "shipping_handling")) throw new RequestError("The main budget already has lines.");
        review.show("Standard costs", STANDARD_LINES.map(line => {
          const quantity = lineQuantity(line.unit, { ...settings, languageExpansionFactor: state.languageExpansionFactor });
          const price = rateForCategory(line.category, settings);
          return line.label + " · " + quantity + " × " + price + " = " + settings.currency + " " + lineAmount(quantity, price);
        }).join("\n"));
        return () => budget.seedDefaultBudget(id);
      }
      if (c.type === "invoice_costs") {
        const data = { ...c, projectId: id };
        const details = await getMouInvoiceDetails({ projectId: id, sharedMouGroupId: null, trigger: "custom" });
        // Use the same display order as invoice issuance, including cross-group selections.
        const plan = planBudgetLineInvoice(data, { projectTitle: project.title, items: await getProjectBudget(id), currency: settings.currency,
          recipientName: details.recipientName, recipientEmail: settings.partnerContactEmail?.trim() || details.contactEmail || null,
          recipientAddress: details.billingAddress });
        review.show("New invoice and receivable", [plan.recipientName, plan.recipientEmail, plan.recipientAddress,
          plan.currency + " " + plan.amount + " of " + plan.total, plan.description].filter(Boolean).join("\n"));
        review.track(plan.fingerprint);
        return requestId => createBudgetLineInvoice({ ...data, requestId, reviewedFingerprint: plan.fingerprint });
      }
      const line = requireRow(state.lines.find(l => l.id === c.lineId));
      if (line.shippingQuoteId || line.category === "shipping_handling" || line.category === "print_ship") {
        throw new RequestError("Manage linked shipping and printing costs on Print.");
      }
      review.show("Current cost", line.label + " · " + line.currency + " " + line.amount + " · Partner " +
        lineAmount(line.quantity, line.partnerUnitPrice ?? line.unitPrice));
      if (c.type === "remove_cost") return () => budget.deleteBudgetLine(c.lineId);
      if (line.category === "custom") throw new RequestError("Custom costs have no standard rate.");
      const rate = rateForCategory(line.category, settings);
      review.show("Standard rate", rate + " · " + line.currency + " " + lineAmount(line.quantity, rate));
      return () => budget.resetBudgetLineRate(c.lineId);
    }
    case "record_receipt": {
      const duplicates = await db.select({ id: fundingReceipts.id }).from(fundingReceipts).where(and(
        eq(fundingReceipts.projectId, id), eq(fundingReceipts.amount, c.amount.toFixed(2)),
        eq(fundingReceipts.currency, c.currency), eq(fundingReceipts.receivedDate, c.receivedDate)));
      if (duplicates.length) throw new RequestError("Check the matching receipt before adding another.");
      review.show("Effect", "Record new funds received outside a scheduled installment. This changes project funding totals.");
      return () => budget.addReceipt(id, { ...c, note: c.evidence });
    }
    case "request_invoice": case "generate_invoice": case "receive_installment": {
      const [payment] = await db.select().from(mouPayments).where(and(eq(mouPayments.id, c.paymentId), eq(mouPayments.projectId, id)));
      if (!payment || payment.paidAt) throw new RequestError("Choose an unpaid installment from this project.");
      const details = await getMouInvoiceDetails(payment);
      review.track([payment, details]);
      review.show("Installment", [payment.partnerName, details.recipientName, details.billingAddress,
        payment.currency + " " + payment.amount, payment.trigger, payment.dueDate, details.description].filter(Boolean).join("\n"));
      if (c.type === "receive_installment") {
        if (payment.sharedMouGroupId) {
          const links = await db.select({ title: projects.title, allocation: sharedMouMemberships.allocationAmount, id: projects.id })
            .from(sharedMouMemberships).innerJoin(projects, eq(projects.id, sharedMouMemberships.projectId))
            .where(and(eq(sharedMouMemberships.groupId, payment.sharedMouGroupId), eq(sharedMouMemberships.active, true))).orderBy(projects.id);
          review.track(links);
          review.show("Split receipt using these allocations", links.map(l => l.title + " · " + l.allocation).join("\n"));
        }
        review.show("Effect", "Record funds received and mark the installment paid.");
        return () => budget.markPaymentPaid(c.paymentId, c);
      }
      if (c.type === "request_invoice") {
        review.show("Effect", "Request invoice preparation. Sastra may notify the responsible teammate.");
        return () => budget.requestMouInvoice(c.paymentId);
      }
      return () => budget.generateMouInvoice(c.paymentId, { description: c.description });
    }
    case "record_invoice_sent":
      await invoiceTarget(id, c.invoiceId, review);
      return () => budget.markInvoiceSent(c.invoiceId, c);
    case "mark_paid": {
      const table = c.ledger === "license_fee" ? licenseFeePayments : c.ledger === "royalty" ? royaltyPayments : printPayments;
      const [row] = await db.select({ currency: table.currency, amount: table.amount, dueDate: table.dueDate, paidAt: table.paidAt })
        .from(table).where(and(eq(table.projectId, id), eq(table.id, c.paymentId)));
      if (!row || row.paidAt) throw new RequestError("Choose an unpaid item from this project.");
      review.show("Record payment", row.currency + " " + row.amount + " · Due " + row.dueDate + ". This can close the related task.");
      review.track(row);
      return () => c.ledger === "license_fee" ? markLicenseFeePaid(c.paymentId) :
        c.ledger === "royalty" ? budget.markRoyaltyPaid(c.paymentId) : printing.markPrintPaymentPaid(c.paymentId);
    }
    case "set_obligation_active": {
      const [row] = await db.select().from(licenseObligations).where(and(eq(licenseObligations.projectId, id), eq(licenseObligations.id, c.obligationId)));
      review.show("Duty", requireRow(row).label + " · " + row.text);
      review.track(row);
      return () => toggleObligationActive(row.id, c.active);
    }
    case "print_funding": return () => updateProjectPrintFunding(id, c.status);
    case "create_print_run":
      if (c.fundingGoal && !c.fundingCurrency) throw new RequestError("Include the funding currency.");
      return () => printing.createPrintRun(id, c);
    case "import_printer_quote":
      review.show("Extraction", "Send the pasted quote to the configured extraction service. Review the figures before accepting.");
      return () => printing.createQuoteFromText(c.runId, c.quoteText);
    case "schedule_print_payment": return () => printing.addPrintPayment(c.runId, c);
    case "review_quote": {
      const [quote] = await db.select().from(printQuotes).where(and(eq(printQuotes.projectId, id), eq(printQuotes.id, c.quoteId)));
      review.track(requireRow(quote));
      review.show("Printer quote", [quote.title, quote.currency + " " + quote.totalAmount, quote.quantityCps + " copies",
        quote.paymentTerms, quote.depositAmount && "Deposit " + quote.depositAmount, quote.balanceAmount && "Balance " + quote.balanceAmount,
        "Accepting can update the budget and schedule payments."].filter(Boolean).join("\n"));
      if (quote.reviewFlags?.length && c.decision === "accept") throw new RequestError("Resolve the flagged figures on Print first.");
      return () => c.decision === "accept" ? printing.acceptPrintQuote(c.quoteId, false) :
        c.decision === "reject" ? printing.rejectPrintQuote(c.quoteId) : c.decision === "reopen" ?
          printing.reopenPrintQuote(c.quoteId) : budget.addAcceptedPrintQuoteBudgetLine(c.quoteId);
    }
    case "save_partner": case "save_publisher":
      review.show("Directory", "Create or reuse a workspace directory entry. The project's linked organizations stay unchanged.");
      return () => c.type === "save_partner" ? createPartner(c) : createHolder(c.name, c.website);
    case "add_partner_contact": {
      const [partner] = await db.select({ name: partners.name }).from(partners).where(eq(partners.id, c.partnerId));
      review.show("Partner", requireRow(partner).name);
      const contacts = await db.select({ email: partnerContacts.email }).from(partnerContacts)
        .where(eq(partnerContacts.partnerId, c.partnerId));
      if (contacts.some(row => row.email?.toLowerCase() === c.email.toLowerCase())) throw new RequestError("This email is already in the partner directory.");
      return () => addPartnerContact(c.partnerId, c);
    }
    case "add_publisher_contact": {
      const [holder] = await db.select({ name: rightsHolders.name }).from(rightsHolders).where(eq(rightsHolders.id, c.holderId));
      review.show("Publisher", requireRow(holder).name);
      return () => createContact(c.holderId, c.name, c.email, c.role, c.phone);
    }
  }
}
