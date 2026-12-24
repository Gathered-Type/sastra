import "server-only";

import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { reevaluateSharedMouPayments } from "@/lib/agreements/readiness-engine";
import { can } from "@/lib/auth/policy";
import { revalidateBudget } from "@/lib/budget/revalidate";
import { ensureRoyaltyPaymentForProject } from "@/lib/budget/royalty-recurring";
import { ensureRoyaltyReminderTask } from "@/lib/budget/royalty-reminder";
import { db } from "@/lib/db";
import { files, fileAttachments, licenseObligations, projects, recurringTasks, user } from "@/lib/db/schema";
import { ensureLicenseFeePaymentsForProject } from "@/lib/rights/license-fee-recurring";
import { insertTaskInTransaction, notifyAssignment } from "@/lib/tasks/create";
import { materializeRuleById } from "@/lib/tasks/recurring";
import { logger } from "@/lib/logger";
import { type ProjectSetup, RequestError } from "./operations";
import { planBudget, saveBudget } from "./setup-budget";
import { planSharedMou, saveSharedMou } from "./setup-shared-mou";
import { planRights, saveRights } from "./setup-rights";
import { projectSetupState, type SetupTransaction } from "./setup-state";
import { verifyUpload } from "./uploads";

const titleKey = (title: string) => title.trim().toLowerCase();
const recurring = (cadence: string) => ["monthly", "quarterly", "annual"].includes(cadence);
const titleCase = (key: string) => key.replace(/([A-Z])/g, " $1").replace(/^./, c => c.toUpperCase());
const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export async function prepareSetup(input: ProjectSetup, actorId: string, reader: Pick<typeof db, "select"> = db) {
  const state = await projectSetupState(input.project, reader);
  const { agreement, obligations = [], tasks = [], details, royalties, attachment, existingProjectFileId } = input;
  if ((!agreement && !input.budget && !royalties && !obligations.length && !tasks.length && !Object.keys(details ?? {}).length) ||
    (agreement && Object.keys(agreement).length === 1 && !attachment && !existingProjectFileId && !obligations.length)) {
    throw new RequestError("Specify the setup changes or attach an agreement.");
  }
  if (attachment && existingProjectFileId) throw new RequestError("Choose only one agreement file.");
  if (JSON.stringify(input).length > 32_000) throw new RequestError("Split this setup into smaller reviews.");
  const projectId = state.project.id;
  const people = new Set([actorId]);
  for (const id of [agreement?.fee?.assigneeId, agreement?.renewalAssigneeId, royalties && (royalties.assigneeId ?? state.budget?.royaltyTaskAssigneeId),
    ...obligations.map(o => o.assigneeId), ...tasks.map(t => t.assigneeId),
    ...input.budget?.expectedPayments?.map(p => p.invoiceAssigneeId) ?? []]) if (id) people.add(id);
  const team = await reader.select({ id: user.id, name: user.name, email: user.email }).from(user)
    .where(and(inArray(user.id, [...people]), eq(user.isActive, true), eq(user.isBot, false))).orderBy(user.id);
  if (team.length !== people.size) throw new RequestError("Choose active teammates from find_teammates.");
  const who = (id = actorId) => {
    const person = team.find(t => t.id === id)!;
    return person.name + " (" + person.email + ")";
  };
  const preview: { label: string; value: string }[] = [];
  const add = (label: string, value: string) => { preview.push({ label, value }); };
  // Only render validated, allowlisted input. Never interpolate a file or email into HTML.
  const fields = (data: object, before?: object) => Object.entries(data).flatMap(([key, value]): string[] => {
    if (value === undefined) return [];
    const old = before && (before as Record<string, unknown>)[key];
    const shown = key.endsWith("ssigneeId") ? who(value) : typeof value === "object" ? "\n" + fields(value).join("\n")
      : typeof value === "boolean" ? value ? "Yes" : "No" : String(value);
    return [titleCase(key).replace(/Assignee Id$/, "Assignee") + " · " + (old != null ? String(old) + " → " : "") + shown];
  });
  add("Project", state.project.title + " (" + input.project + ")");
  if (input.source) add("Source reference", input.source);
  if (details) add("Project changes", fields(details, state.project).join("\n"));
  const rights = planRights(input, state, add, actorId);
  if (agreement) {
    const existing = state.rights;
    if (existing) {
      const replaced = Object.entries(rights ?? {}).filter(([key, value]) => {
        const old = existing[key as keyof typeof existing];
        return !["notes", "projectId", "overallStatus"].includes(key) && old != null && value !== undefined && old !== value;
      }).map(([key]) => titleCase(key) + " · " + existing[key as keyof typeof existing]);
      if (replaced.length) add("Previous terms", replaced.join("\n"));
    }
    add("Agreement", fields(agreement).join("\n"));
    if (agreement.publisher || agreement.copyrightHolder) add("Directory", "Reuse matching publishers and contacts or add new entries. A new publisher replaces the old contact.");
    if (agreement.fee && !agreement.fee.assigneeId) add("Fee reminder", who());
  }
  if (attachment) {
    if (state.documents.some(d => d.slot === agreement?.slot && d.name === attachment.name && d.size === attachment.size)) {
      throw new RequestError("A document of this name and size is already filed here. Check it or give a different version a distinct filename.");
    }
    add("New document", attachment.name + " · " + attachment.mime + " · " + attachment.size + " bytes");
    add("SHA-256", attachment.sha256);
  }
  if (existingProjectFileId) {
    const [file] = await reader.select({ name: files.originalName, size: files.sizeBytes }).from(files)
      .innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id))
      .where(and(eq(files.id, existingProjectFileId), eq(fileAttachments.targetType, "project"),
        eq(fileAttachments.targetId, projectId), eq(files.purpose, "workspace_attachment"), eq(files.status, "ready")));
    if (!file || state.documents.some(d => d.fileId === existingProjectFileId && d.slot === agreement?.slot)) {
      throw new RequestError("Choose an unlinked file from this project's Files.");
    }
    add("Link existing file", file.name + " · " + file.size + " bytes\nKeep the original under Files.");
  }
  const titles = new Set(state.tasks.map(t => titleKey(t.title)));
  const labels = new Set(state.obligations.map(o => titleKey(o.label)));
  for (const [index, o] of obligations.entries()) {
    if (labels.has(titleKey(o.label)) || state.obligations.some(old => old.text === o.text)) {
      throw new RequestError("Check the existing obligations. Do not repeat a duty.");
    }
    labels.add(titleKey(o.label));
    if (recurring(o.cadence) !== !!o.firstDueDate) throw new RequestError("Include a confirmed first due date for recurring reports only.");
    const scheduled = recurring(o.cadence) || o.cadence === "per_artwork";
    if (scheduled && titles.has(titleKey(o.label))) throw new RequestError("A matching reminder task already exists.");
    if (scheduled) titles.add(titleKey(o.label));
    add("Obligation " + (index + 1), [...fields(o), ...(scheduled ? ["Create " +
      (recurring(o.cadence) ? "a recurring report reminder" : "a milestone task") + " for " + who(o.assigneeId)] : [])].join("\n"));
  }
  for (const [index, t] of tasks.entries()) {
    if (titles.has(titleKey(t.title))) throw new RequestError("A matching task exists. Check the task list before adding work.");
    titles.add(titleKey(t.title));
    add("New task " + (index + 1), fields({ ...t, assigneeId: t.assigneeId ?? actorId }).join("\n"));
  }
  if (royalties) {
    add("Royalty settings", fields({ ...royalties, assigneeId: royalties.assigneeId ?? state.budget?.royaltyTaskAssigneeId ?? actorId }).join("\n"));
    if (state.project.requiresRoyalties) add("Current royalties", [state.project.royaltyPercentage && state.project.royaltyPercentage + "%",
      state.budget?.royaltyAmount, state.budget?.royaltyCurrency, state.budget?.royaltyFrequency, state.budget?.royaltyRecipientEmail].filter(Boolean).join(" · "));
  }
  const sharedMou = await planSharedMou(input, reader, actorId, add);
  const budget = planBudget(input, state, add, actorId);
  for (const [i, payment] of (budget?.payments ?? []).entries()) {
    if (payment.invoiceAssigneeId) add("Invoice owner " + (i + 1), who(payment.invoiceAssigneeId));
  }
  if (budget?.partner) add("Partner directory", "Reuse or add this organization and contact. Fill in missing directory details.");
  if (budget?.payments.length) add("Funding", "These are expected payments only. No funds are recorded as received.");
  if (tasks.length || obligations.length || royalties || agreement?.fee || sharedMou) add("Notifications", "Sastra may notify assigned teammates.");
  if (JSON.stringify(preview).length > 48_000) throw new RequestError("Split this setup into smaller reviews.");
  return { input, preview, projectId, rights, budget, sharedMou, previous: state.rights, digest: hash([input, state, preview, team, sharedMou]) };
}

async function saveWork(tx: SetupTransaction, projectId: string, rightsItemId: string | undefined, input: ProjectSetup, actorId: string) {
  const rules: string[] = [];
  const assignments: { id: string; assignee: string }[] = [];
  const create = async (task: NonNullable<ProjectSetup["tasks"]>[number]) => {
    const assignee = task.assigneeId ?? actorId;
    const { id } = await insertTaskInTransaction(tx, { projectId, title: task.title, assignedTo: assignee,
      description: task.description, priority: task.priority, dueDate: task.dueDate, dueDateIsManual: !!task.dueDate,
      isMilestone: task.isMilestone }, actorId, "direct");
    assignments.push({ id, assignee });
    return id;
  };
  for (const o of input.obligations ?? []) {
    let recurringTaskId, taskId;
    const assigneeId = o.assigneeId ?? actorId;
    if (recurring(o.cadence)) {
      const [rule] = await tx.insert(recurringTasks).values({ projectId, title: o.label, description: o.text,
        assigneeId, createdBy: actorId, frequency: o.cadence, anchorDate: o.firstDueDate! }).returning({ id: recurringTasks.id });
      recurringTaskId = rule.id;
      rules.push(rule.id);
    } else if (o.cadence === "per_artwork") {
      taskId = await create({ title: o.label, description: o.text, assigneeId, priority: "high", isMilestone: true });
    }
    await tx.insert(licenseObligations).values({ ...o, projectId, rightsItemId, createdBy: actorId, taskId, recurringTaskId,
      assigneeId: recurringTaskId || taskId ? assigneeId : o.assigneeId });
  }
  for (const task of input.tasks ?? []) await create(task);
  return { assignments, rules };
}

export async function applySetup(prepared: Awaited<ReturnType<typeof prepareSetup>>, actor: { id: string; role?: string | null }, requestId: string) {
  if (!can(actor, "project.edit") || !can(actor, "rights.edit") || !can(actor, "budget.edit") || !can(actor, "tasks.manage")) {
    throw new Error("Setup unavailable");
  }
  const { projectId, input } = prepared;
  if (input.attachment) await verifyUpload(requestId, input.attachment);
  const work = await db.transaction(async tx => {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("update");
    if (!project) throw new Error("Project unavailable");
    const plan = await prepareSetup(input, actor.id, tx);
    if (plan.digest !== prepared.digest) throw new Error("Setup changed");
    if (input.details || input.royalties) await tx.update(projects).set({ ...input.details, updatedAt: new Date(),
      ...(input.royalties ? { requiresRoyalties: true, royaltyPercentage: input.royalties.percentage?.toFixed(2) } : {}),
    }).where(eq(projects.id, projectId));
    const rightsId = await saveRights(tx, input, plan.previous, plan.rights, actor.id, requestId);
    const groupId = plan.sharedMou ? await saveSharedMou(tx, plan.sharedMou,
      input.attachment ? requestId : input.existingProjectFileId) : undefined;
    if (plan.budget) await saveBudget(tx, plan.budget, actor.id, groupId);
    return { groupId, ...await saveWork(tx, projectId, rightsId, input, actor.id) };
  }, { isolationLevel: "serializable" });

  // The approved records are committed. A failed notification or daily
  // reminder job must never trigger another import of the same agreement.
  const followUps = [
    ...(work.groupId ? [reevaluateSharedMouPayments({ groupId: work.groupId, actorId: actor.id })] : []),
    ...work.assignments.map(a => notifyAssignment(a.id, a.assignee, actor.id)),
    ...work.rules.map(id => materializeRuleById(id)),
    ...(input.agreement?.fee ? [ensureLicenseFeePaymentsForProject(projectId, actor.id)] : []),
    ...(input.royalties ? [ensureRoyaltyPaymentForProject(projectId, actor.id), ensureRoyaltyReminderTask(projectId, actor.id)] : []),
  ];
  const results = await Promise.allSettled(followUps);
  if (results.some(r => r.status === "rejected")) logger.warn("Project setup reminder or notification failed", { requestId });
  await revalidateBudget(projectId).catch(() => logger.warn("Project setup refresh failed", { requestId }));
  if (work.groupId) {
    revalidatePath("/agreements");
    revalidatePath("/projects/[slug]", "layout");
  }
  revalidatePath("/settings/partners");
  revalidatePath("/settings/rights-holders");
  return projectId;
}
