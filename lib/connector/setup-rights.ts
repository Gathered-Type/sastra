import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { fileAttachments, rightsContacts, rightsHolders, rightsItems } from "@/lib/db/schema";
import { addMonthsYmd, deriveOverall } from "@/lib/rights/derive";
import { type ProjectSetup, RequestError } from "./operations";
import type { AddField, SetupState, SetupTransaction } from "./setup-state";
import { publishUpload } from "./uploads";

type Agreement = NonNullable<ProjectSetup["agreement"]>;
const label = (s: string) => s.replaceAll("_", " ");
const stepName = { mou: "MoU", license: "License" };

export function planRights(input: ProjectSetup, state: SetupState, add: AddField, actorId: string) {
  const a = input.agreement;
  const old = state.rights;
  if (!a) {
    if (input.attachment || input.existingProjectFileId) throw new RequestError("Choose agreement.slot for this file.");
    if (input.obligations && !old) throw new RequestError("Include the agreement these obligations belong to.");
    return;
  }
  const license = a.slot === "license";
  const name = stepName[a.slot];
  if (a.slot === "mou" && (a.fee || a.termMonths || a.autoRenews !== undefined || a.renewalMonths ||
    a.renewalNoticeDays !== undefined || a.renewalLeadDays !== undefined || a.renewalAssigneeId)) {
    throw new RequestError("Use the license slot for license fees, terms or renewal settings.");
  }
  if (license && a.mouCommercial !== undefined) throw new RequestError("Use the MoU slot for MoU permissions.");
  if (a.status === "signed" ? !a.signedDate || !a.signatureEvidence : a.signedDate || a.signatureEvidence) {
    throw new RequestError("Only set signed status with a date and evidence of all signatures. Otherwise omit both and use in_progress.");
  }
  if (a.contact && !a.publisher) throw new RequestError("Include the publisher or MoU counterparty for this contact.");
  const priorStatus = license ? old?.licenseStatus : old?.mouStatus;
  if (priorStatus === "signed" && a.status === "in_progress") throw new RequestError("Review the existing signed record in Sastra.");
  if (a.fee && (state.licenseFees.length || old?.licenseFeeAmount)) throw new RequestError("A license fee already exists. Review the existing payable first.");
  const other = license ? "mou" : "license";
  const otherUsed = !!old && (state.documents.some(d => d.slot === other) ||
    (license ? old.mouHolderId || old.mouTaskId || old.mouSignedDate || old.mouAssignedTo || old.mouStatus === "in_progress" || old.mouStatus === "signed" :
      old.licenseHolderId || old.licenseTaskId || old.licenseFeeAmount || old.licenseAssignedTo || old.licenseSignedDate || old.licenseStatus === "signed" || old.licenseStatus === "in_progress"));
  const single = license ? "license_only" : "mou_only";
  const type = a.agreementType ?? (old && old.agreementType !== single ? "mou_plus_license" : single);
  if (type !== "mou_plus_license" && (type !== single || otherUsed)) throw new RequestError("Keep both steps to preserve the existing agreement.");
  const mouStatus = type === "license_only" ? "not_needed" : (!license && a.status) || ((!license || old?.agreementType === "license_only") && old?.mouStatus === "not_needed" ? null : old?.mouStatus) || "not_started";
  const licenseStatus = type === "mou_only" ? "not_needed" : (license && a.status) || ((license || old?.agreementType === "mou_only") && old?.licenseStatus === "not_needed" ? null : old?.licenseStatus) || "not_started";
  const start = a.signedDate ?? old?.licenseSignedDate ?? a.effectiveDate ?? old?.rightsStartDate;
  const expiry = a.expiresDate ?? (a.termMonths && start ? addMonthsYmd(start, a.termMonths) : undefined);
  if (expiry && a.effectiveDate && expiry < a.effectiveDate) throw new RequestError("Check the effective and expiry dates.");
  const notes = [a.number && name + " number · " + a.number, a.signatureEvidence && name + " signatures · " + a.signatureEvidence, a.notes]
    .filter((s): s is string => !!s && !old?.notes?.split("\n").includes(s));
  const patch: typeof rightsItems.$inferInsert = {
    projectId: state.project.id, agreementType: type, mouStatus, licenseStatus,
    overallStatus: deriveOverall(type, mouStatus, licenseStatus),
    ...(license ? { licenseSignedDate: a.signedDate, licenseExpiresDate: expiry } :
      { mouSignedDate: a.signedDate, mouExpiresDate: expiry }),
    rightsStartDate: a.effectiveDate, completeByDate: a.completeByDate, commercialGranted: a.commercialGranted,
    mouCommercial: a.mouCommercial, territory: a.territory, maxCopies: a.maxCopies,
    formatPrint: a.formatPrint, formatEbook: a.formatEbook, formatAudio: a.formatAudio, formatVideo: a.formatVideo,
    copyrightNotice: a.copyrightNotice, licenseTermMonths: a.termMonths, licenseAutoRenews: a.autoRenews,
    licenseRenewalMonths: a.renewalMonths, licenseRenewalNoticeDays: a.renewalNoticeDays,
    licenseRenewalLeadDays: a.renewalLeadDays, licenseRenewalAssignedTo: a.renewalAssigneeId,
    notes: notes.length ? [old?.notes, ...notes].filter(Boolean).join("\n") : undefined,
    ...(a.fee ? { licenseFeeAmount: a.fee.amount.toFixed(2), licenseFeeCurrency: a.fee.currency, licenseFeeDueDate: a.fee.dueDate,
      licenseFeeRecurs: a.fee.recurs, licenseFeeAssignedTo: a.fee.assigneeId ?? actorId } : {}),
  };
  add("Destination", state.project.title + " → Rights & MOUs → " + name);
  add("Rights steps", label(type) + "\nMoU · " + label(mouStatus) + "\nLicense · " + label(licenseStatus));
  const priorPublisherId = license ? old?.licenseHolderId : old?.mouHolderId;
  const publisher = state.publisherNames.find(p => p.id === priorPublisherId);
  if (publisher) add("Current publisher", publisher.name);
  if (expiry && !a.expiresDate) add("Calculated expiry", expiry);
  if (a.fee) add("Fee effect", "Create an unpaid license fee and a reminder. No payment will be made.");
  if (input.emailAttachmentId) add("Source", "Copy the original correspondence attachment into the project.");
  if (input.attachment || input.existingProjectFileId) add("File access", "Active workspace members can download this document. Existing files stay in place.");
  return patch;
}

async function holder(tx: SetupTransaction, name: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"rights:" + name.toLowerCase()}))`);
  const matches = await tx.select({ id: rightsHolders.id }).from(rightsHolders)
    .where(sql`lower(trim(${rightsHolders.name})) = lower(${name})`).limit(2);
  if (matches.length > 1) throw new RequestError("Resolve duplicate publishers in Sastra before continuing.");
  if (matches.length) return matches[0].id;
  const [created] = await tx.insert(rightsHolders).values({ name }).returning({ id: rightsHolders.id });
  return created.id;
}

async function contactId(tx: SetupTransaction, holderId: string, contact: NonNullable<Agreement["contact"]>) {
  const rows = await tx.select().from(rightsContacts).where(and(eq(rightsContacts.holderId, holderId),
    sql`lower(${rightsContacts.name}) = lower(${contact.name})`));
  const match = rows.find(c => (!contact.email || contact.email.toLowerCase() === c.email?.toLowerCase()) &&
    (!contact.phone || c.phone === contact.phone));
  if (match) return match.id;
  const [created] = await tx.insert(rightsContacts).values({ holderId, ...contact }).returning({ id: rightsContacts.id });
  return created.id;
}

export async function saveRights(tx: SetupTransaction, input: ProjectSetup, old: SetupState["rights"],
  patch: ReturnType<typeof planRights>, actorId: string, requestId: string) {
  const a = input.agreement;
  if (!a || !patch) return old?.id;
  if (a.publisher) {
    const id = await holder(tx, a.publisher);
    const contact = a.contact ? await contactId(tx, id, a.contact) : undefined;
    if (a.slot === "license") {
      patch.licenseHolderId = id;
      patch.licenseContactId = contact ?? (id === old?.licenseHolderId ? undefined : null);
    } else {
      patch.mouHolderId = id;
      patch.mouContactId = contact ?? (id === old?.mouHolderId ? undefined : null);
    }
  }
  if (a.copyrightHolder) patch.copyrightHolderId = await holder(tx, a.copyrightHolder);
  const [record] = old ? await tx.update(rightsItems).set({ ...patch, updatedAt: new Date() })
    .where(eq(rightsItems.id, old.id)).returning({ id: rightsItems.id }) :
    await tx.insert(rightsItems).values({ ...patch, createdBy: actorId }).returning({ id: rightsItems.id });
  if (input.attachment) await publishUpload(tx, requestId, actorId, "rights_item", record.id, a.slot);
  if (input.existingProjectFileId) await tx.insert(fileAttachments).values({
    targetType: "rights_item", targetId: record.id, label: a.slot, fileId: input.existingProjectFileId,
  });
  return record.id;
}
