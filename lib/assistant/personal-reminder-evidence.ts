import "server-only";

import { and, eq, gt, isNotNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { sharedMouGroups, sharedMouMemberships } from "@/lib/db/schema/agreements";
import { fundingReceipts } from "@/lib/db/schema/budget";
import { assistantPersonalReminders } from "@/lib/db/schema/personal-reminders";
import { phases, projects } from "@/lib/db/schema/projects";
import { rightsItems } from "@/lib/db/schema/rights";
import { tasks } from "@/lib/db/schema/tasks";
import { can, type TeamRole } from "@/lib/auth/policy";
import { canReadTask } from "@/lib/tasks/access";
import type { PersonalReminderTarget } from "./personal-reminder-state";

export type ReminderReader = Pick<typeof db, "select">;
export type ReminderOwner = { id: string; role: TeamRole; timezone: string };
export type ReminderEvidence = { label: string | null; href: string | null; recorded: boolean };

export const reminderEvidenceLabels = {
  date: "Dated reminder",
  signed_mou: "Signed MoU",
  signed_license: "Signed license",
  funding_received: "Project funding receipt",
  task_completed: "Task completion",
  translation_completed: "Translation stage completion",
} satisfies Record<PersonalReminderTarget["kind"], string>;

export async function resolveReminderStage(reader: ReminderReader, projectId: string, name: string) {
  const matches = await reader.select({ id: phases.id }).from(phases)
    .where(and(eq(phases.projectId, projectId), sql`lower(btrim(${phases.name})) = lower(${name})`))
    .limit(2);
  return matches.length === 1 ? matches[0].id : null;
}

/** Project records are team-visible. Finance and signed agreement monitors use
 *  the manager boundary for the underlying funding and agreement evidence. */
export async function readReminderEvidence(
  reader: ReminderReader,
  owner: ReminderOwner,
  target: PersonalReminderTarget,
  watchId?: string,
): Promise<ReminderEvidence | null> {
  if (target.kind === "funding_received" && !can(owner, "budget.edit")) return null;
  if ((target.kind === "signed_mou" || target.kind === "signed_license") && !can(owner, "rights.edit")) return null;

  if (target.kind === "task_completed" || (target.kind === "date" && target.taskId)) {
    const taskId = target.taskId;
    if (!taskId) return null;
    const [task] = await reader.select({
      title: tasks.title, projectId: tasks.projectId, status: tasks.status,
      assignedTo: tasks.assignedTo, createdBy: tasks.createdBy, slug: projects.slug,
    }).from(tasks).leftJoin(projects, eq(projects.id, tasks.projectId)).where(eq(tasks.id, taskId)).limit(1);
    if (!task || !canReadTask(owner, task)) return null;
    if (target.kind === "date" && target.projectId && target.projectId !== task.projectId) return null;
    return {
      label: task.title,
      href: task.slug
        ? `/projects/${encodeURIComponent(task.slug)}/tasks?run=all&task=${taskId}`
        : `/tasks?task=${taskId}`,
      recorded: task.status === "done",
    };
  }

  if (!target.projectId) return { label: null, href: null, recorded: false };
  const [project] = await reader.select({ title: projects.title, slug: projects.slug })
    .from(projects).where(eq(projects.id, target.projectId)).limit(1);
  if (!project) return null;
  const projectLink = `/projects/${encodeURIComponent(project.slug)}`;

  if (target.kind === "funding_received") {
    const [receipt] = await reader.select({ id: fundingReceipts.id }).from(fundingReceipts)
      .where(and(
        eq(fundingReceipts.projectId, target.projectId),
        gt(fundingReceipts.amount, "0"),
        // Compare database timestamps directly, preserving their precision and
        // converting the receipt's local timestamp in the database session zone.
        watchId ? sql`${fundingReceipts.createdAt} > (
          select ${assistantPersonalReminders.createdAt} from ${assistantPersonalReminders}
          where ${assistantPersonalReminders.id} = ${watchId} and ${assistantPersonalReminders.userId} = ${owner.id}
        )` : undefined,
      )).limit(1);
    return { label: project.title, href: `${projectLink}/budget`, recorded: !!receipt };
  }

  if (target.kind === "signed_license" || target.kind === "signed_mou") {
    const status = target.kind === "signed_license" ? rightsItems.licenseStatus : rightsItems.mouStatus;
    const [signed] = await reader.select({ id: rightsItems.id }).from(rightsItems)
      .where(and(eq(rightsItems.projectId, target.projectId), eq(status, "signed"))).limit(1);
    if (signed || target.kind === "signed_license") {
      return { label: project.title, href: `${projectLink}/rights`, recorded: !!signed };
    }
    const [shared] = await reader.select({ id: sharedMouGroups.id }).from(sharedMouMemberships)
      .innerJoin(sharedMouGroups, eq(sharedMouGroups.id, sharedMouMemberships.groupId))
      .where(and(
        eq(sharedMouMemberships.projectId, target.projectId),
        eq(sharedMouMemberships.active, true),
        eq(sharedMouGroups.reviewRequired, false),
        isNotNull(sharedMouGroups.signedDate),
      )).limit(1);
    return { label: project.title, href: shared ? `/agreements/${shared.id}` : `${projectLink}/rights`, recorded: !!shared };
  }

  if (target.kind === "translation_completed") {
    const [stage] = await reader.select({
      name: phases.name,
      hasTasks: sql<boolean>`bool_or(${tasks.id} is not null)`,
      allDone: sql<boolean>`bool_and(${tasks.status} = 'done')`,
    }).from(phases)
      .leftJoin(tasks, and(eq(tasks.phaseId, phases.id), eq(tasks.projectId, phases.projectId)))
      .where(and(eq(phases.id, target.phaseId), eq(phases.projectId, target.projectId)))
      .groupBy(phases.id, phases.name);
    if (!stage) return null;
    return { label: `${project.title} · ${stage.name}`, href: `${projectLink}#work-plan`, recorded: stage.hasTasks && stage.allDone };
  }

  return { label: project.title, href: projectLink, recorded: false };
}
