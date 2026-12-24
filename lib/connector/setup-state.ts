import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  budgetItems, fileAttachments, files, licenseFeePayments, licenseObligations, mouPayments,
  projectBudgetSettings, projectPrintSettings, projects, rightsContacts, rightsHolders,
  rightsItems, royaltyPayments, sharedMouGroups, sharedMouMemberships, tasks,
} from "@/lib/db/schema";
import { connectorRead } from "./read-db";
import { RequestError } from "./operations";

export type SetupTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Never use the UI's get-or-create queries for discovery or preview. Reading a
// project must not seed rights, a budget or a directory entry before approval.
export async function projectSetupState(slug: string, reader: Pick<typeof db, "select"> = db) {
  const [p] = await reader.select({
    id: projects.id, title: projects.title, project: projects.slug, kind: projects.kind,
    sourceLanguage: projects.sourceLanguage, targetLanguage: projects.targetLanguage,
    targetLanguageTitle: projects.targetLanguageTitle, description: projects.description,
    startDate: projects.startDate, dueDate: projects.dueDate, estimatedDurationMonths: projects.estimatedDurationMonths,
    mouRequired: projects.mouRequired, requiresRoyalties: projects.requiresRoyalties, royaltyPercentage: projects.royaltyPercentage,
  }).from(projects).where(eq(projects.slug, slug));
  if (!p) throw new RequestError("Choose a project from find_projects.");
  const [rights] = await reader.select().from(rightsItems).where(eq(rightsItems.projectId, p.id));
  const ids = (...values: (string | null)[]) => values.filter((id): id is string => !!id);
  const [publisherNames, contacts, documents, obligations, [budget], [print], lines, expectedPayments, fees, royalties, projectTasks] =
    await Promise.all([
      rights ? reader.select({ id: rightsHolders.id, name: rightsHolders.name }).from(rightsHolders)
        .where(inArray(rightsHolders.id, ids(rights.licenseHolderId, rights.mouHolderId, rights.copyrightHolderId)))
        .orderBy(rightsHolders.id) : [],
      rights ? reader.select({ id: rightsContacts.id, name: rightsContacts.name, email: rightsContacts.email, phone: rightsContacts.phone })
        .from(rightsContacts).where(inArray(rightsContacts.id, ids(rights.licenseContactId, rights.mouContactId)))
        .orderBy(rightsContacts.id) : [],
      rights ? reader.select({ slot: fileAttachments.label, name: files.originalName, fileId: files.id, size: files.sizeBytes })
        .from(fileAttachments).innerJoin(files, eq(files.id, fileAttachments.fileId))
        .where(and(eq(fileAttachments.targetType, "rights_item"), eq(fileAttachments.targetId, rights.id),
          eq(files.status, "ready"), eq(files.purpose, "workspace_attachment"))).orderBy(fileAttachments.id) : [],
      reader.select({ id: licenseObligations.id, label: licenseObligations.label, text: licenseObligations.text,
        clauseRef: licenseObligations.clauseRef, cadence: licenseObligations.cadence, kind: licenseObligations.kind,
        assigneeId: licenseObligations.assigneeId, firstDueDate: licenseObligations.firstDueDate })
        .from(licenseObligations).where(and(eq(licenseObligations.projectId, p.id), eq(licenseObligations.isActive, true)))
        .orderBy(licenseObligations.id),
      reader.select().from(projectBudgetSettings).where(eq(projectBudgetSettings.projectId, p.id)),
      reader.select({ factor: projectPrintSettings.languageExpansionFactor }).from(projectPrintSettings)
        .where(eq(projectPrintSettings.projectId, p.id)),
      reader.select().from(budgetItems).where(and(eq(budgetItems.projectId, p.id), isNull(budgetItems.printRunId)))
        .orderBy(budgetItems.sortOrder, budgetItems.id),
      reader.select({ id: mouPayments.id, trigger: mouPayments.trigger, currency: mouPayments.currency, amount: mouPayments.amount,
        dueDate: mouPayments.dueDate, paymentDueDate: mouPayments.paymentDueDate, partnerName: mouPayments.partnerName, fundingBasis: mouPayments.fundingBasis,
        invoiceAssigneeId: mouPayments.invoiceAssigneeId, shared: mouPayments.sharedMouGroupId, paidAt: mouPayments.paidAt, requirements: mouPayments.deliveryRequirements })
        .from(mouPayments).where(and(eq(mouPayments.projectId, p.id), isNull(mouPayments.printRunId))).orderBy(mouPayments.id),
      reader.select({ id: licenseFeePayments.id, period: licenseFeePayments.period, currency: licenseFeePayments.currency, amount: licenseFeePayments.amount,
        dueDate: licenseFeePayments.dueDate, paidAt: licenseFeePayments.paidAt }).from(licenseFeePayments)
        .where(eq(licenseFeePayments.projectId, p.id)).orderBy(licenseFeePayments.id),
      reader.select({ id: royaltyPayments.id, period: royaltyPayments.period, amount: royaltyPayments.amount, currency: royaltyPayments.currency,
        dueDate: royaltyPayments.dueDate, paidAt: royaltyPayments.paidAt }).from(royaltyPayments)
        .where(eq(royaltyPayments.projectId, p.id)).orderBy(royaltyPayments.id),
      reader.select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate, status: tasks.status })
        .from(tasks).where(eq(tasks.projectId, p.id)).orderBy(tasks.id),
    ]);
  const sharedFunding = await reader.select({ id: sharedMouGroups.id, name: sharedMouGroups.name, partner: sharedMouGroups.counterparty,
    total: sharedMouGroups.agreementTotal, currency: sharedMouGroups.currency, allocation: sharedMouMemberships.allocationAmount })
    .from(sharedMouMemberships).innerJoin(sharedMouGroups, eq(sharedMouGroups.id, sharedMouMemberships.groupId))
    .where(and(eq(sharedMouMemberships.projectId, p.id), eq(sharedMouMemberships.active, true))).orderBy(sharedMouGroups.id);
  return { sharedFunding, project: p, rights: rights ?? null, publisherNames, contacts, documents, obligations, licenseFees: fees,
    royalties, budget: budget ?? null, languageExpansionFactor: print?.factor, lines, expectedPayments, tasks: projectTasks };
}

export type SetupState = Awaited<ReturnType<typeof projectSetupState>>;
export type AddField = (label: string, value: string) => void;

// Keep free-text financial and private notes out of the agent's results. The
// fuller snapshot above is used internally to detect edits during review.
export async function readProjectSetup(slug: string) {
  const state = await connectorRead(reader => projectSetupState(slug, reader));
  const { budget, rights, lines } = state;
  return {
    ...state,
    rights: rights && {
      id: rights.id, agreementType: rights.agreementType, overallStatus: rights.overallStatus,
      mouStatus: rights.mouStatus, mouCommercial: rights.mouCommercial, mouSignedDate: rights.mouSignedDate,
      mouExpiresDate: rights.mouExpiresDate, mouHolderId: rights.mouHolderId, mouContactId: rights.mouContactId,
      licenseStatus: rights.licenseStatus, licenseSignedDate: rights.licenseSignedDate, licenseHolderId: rights.licenseHolderId,
      licenseContactId: rights.licenseContactId, licenseExpiresDate: rights.licenseExpiresDate,
      licenseTermMonths: rights.licenseTermMonths, licenseAutoRenews: rights.licenseAutoRenews,
      licenseRenewalMonths: rights.licenseRenewalMonths, licenseRenewalNoticeDays: rights.licenseRenewalNoticeDays,
      licenseRenewalLeadDays: rights.licenseRenewalLeadDays, licenseRenewalAssignedTo: rights.licenseRenewalAssignedTo,
      licenseFeeAmount: rights.licenseFeeAmount, licenseFeeCurrency: rights.licenseFeeCurrency,
      licenseFeeDueDate: rights.licenseFeeDueDate, licenseFeeRecurs: rights.licenseFeeRecurs,
      copyrightHolderId: rights.copyrightHolderId, copyrightNotice: rights.copyrightNotice, territory: rights.territory,
      formatPrint: rights.formatPrint, formatEbook: rights.formatEbook, formatAudio: rights.formatAudio, formatVideo: rights.formatVideo,
      commercialGranted: rights.commercialGranted, rightsStartDate: rights.rightsStartDate,
      completeByDate: rights.completeByDate, maxCopies: rights.maxCopies,
    },
    budget: budget && {
      currency: budget.currency, wordCount: budget.wordCount, wordsPerPage: budget.wordsPerPage,
      sourcePageCount: budget.sourcePageCount, workDescription: budget.workDescription, partnerName: budget.partnerName,
      partnerContactFirstName: budget.partnerContactFirstName, partnerContactLastName: budget.partnerContactLastName,
      partnerContactEmail: budget.partnerContactEmail, royaltyFrequency: budget.royaltyFrequency,
      royaltyAmount: budget.royaltyAmount, royaltyCurrency: budget.royaltyCurrency,
      royaltyRecipientEmail: budget.royaltyRecipientEmail, royaltyDueMonth: budget.royaltyDueMonth,
      royaltyDueDay: budget.royaltyDueDay, royaltyTaskAssigneeId: budget.royaltyTaskAssigneeId,
    },
    lines: lines.map(l => ({ id: l.id, label: l.label, group: l.group, category: l.category, unit: l.unit, currency: l.currency,
      quantity: l.quantity, isAutoQuantity: l.isAutoQuantity, unitPrice: l.unitPrice, amount: l.amount,
      partnerLabel: l.partnerLabel, partnerVisible: l.partnerVisible, partnerUnitPrice: l.partnerUnitPrice })),
  };
}
