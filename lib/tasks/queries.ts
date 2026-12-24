import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias, QueryBuilder, type PgSelect } from "drizzle-orm/pg-core";

import { db } from "@/lib/db";
import {
  phases,
  printRuns,
  projects,
  recurringTasks,
  licenseObligations,
  taskComments,
  taskDependencies,
  taskDriveFiles,
  timeEntries,
  tasks,
  taskQueues,
  units,
  user,
  budgetApprovalAssignments,
  budgetApprovalRequests,
  emailTaskSuggestions,
  taskEmailSources,
  printPayments,
  royaltyPayments,
  licenseFeePayments,
  mouPayments,
} from "@/lib/db/schema";
import { nextDueDate, type Frequency } from "@/lib/recurring/schedule";
import { daysUntil } from "@/lib/format";
import { getTeamTrackedSeconds } from "./time-queries";
import { escapeLikePattern, MY_WORK_RECENT_DONE_DAYS } from "./search";
import type { TaskAssignmentSource } from "./assignment";

const todayIso = () => new Date().toISOString().slice(0, 10);

export type RecurringTaskRow = {
  id: string;
  title: string;
  description: string | null;
  frequency: string;
  anchorDate: string;
  endDate: string | null;
  isActive: boolean;
  priority: string;
  assigneeId: string | null;
  assigneeName: string | null;
  sourceObligationId: string | null;
  sourceClauseRef: string | null;
  nextDue: string | null;
};

/** Recurring rules for a project, with the next computed due date. */
export async function listRecurringTasks(
  projectId: string
): Promise<RecurringTaskRow[]> {
  const rows = await db
    .select({
      id: recurringTasks.id,
      title: recurringTasks.title,
      description: recurringTasks.description,
      frequency: recurringTasks.frequency,
      anchorDate: recurringTasks.anchorDate,
      endDate: recurringTasks.endDate,
      isActive: recurringTasks.isActive,
      priority: recurringTasks.priority,
      assigneeId: recurringTasks.assigneeId,
      assigneeName: user.name,
      sourceObligationId: licenseObligations.id,
      sourceClauseRef: licenseObligations.clauseRef,
    })
    .from(recurringTasks)
    .leftJoin(user, eq(user.id, recurringTasks.assigneeId))
    .leftJoin(
      licenseObligations,
      eq(licenseObligations.recurringTaskId, recurringTasks.id)
    )
    .where(eq(recurringTasks.projectId, projectId))
    .orderBy(asc(recurringTasks.createdAt));

  return rows.map((r) => ({
    ...r,
    nextDue: r.isActive
      ? nextDueDate(r.anchorDate, r.frequency as Frequency, todayIso(), r.endDate)
      : null,
  }));
}

export type TaskRow = {
  lectioManaged?: boolean;
  id: string;
  createdBy?: string | null;
  projectId: string | null;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  isMilestone: boolean;
  rank: number;
  isNextUp: boolean;
  blockedByTitle: string | null;
  estimateHours: string | null;
  updatedAt: Date;
  assignedTo: string | null;
  assigneeName: string | null;
  assignedBy: string | null;
  assignedByName: string | null;
  assignedAt: Date | null;
  assignmentSource: TaskAssignmentSource;
  assignmentDeferredAt: Date | null;
  printRunId: string | null;
  printPaymentId: string | null;
  printPaymentStatus: string | null;
  printWireRequestedAt: Date | null;
  printPaymentDueDate: string | null;
  printPaymentNeededByDate: string | null;
  royaltyPaymentId: string | null;
  licenseFeePaymentId: string | null;
  mouInvoicePaymentId: string | null;
  mouInvoiceSharedGroupId: string | null;
  printRunTitle: string | null;
  printRunKind: string | null;
  printNumber: number | null;
  phaseId: string | null;
  phaseName: string | null;
  unitId: string | null;
  unitName: string | null;
  driveFolderId: string | null;
  driveFolderName: string | null;
  driveFolderUrl: string | null;
  driveFileCount: number;
  driveFileName: string | null;
  driveFileUrl: string | null;
  sourceRecurringTaskId: string | null;
  approvalAssignmentId: string | null;
  approvalRequestId: string | null;
  approvalDecision: "pending" | "approved" | "changes_requested" | null;
  approvalRequestStatus:
    | "pending"
    | "approved"
    | "changes_requested"
    | "superseded"
    | null;
  approvalProjectSlug: string | null;
  approvalQuotationId?: string | null;
  approvalPrintRunId?: string | null;
  hasEmailSource?: boolean;
  sourceEmailSuggestionId: string | null;
  sourceEmailThreadId: string | null;
  sourceEmailUrl: string | null;
  sourceEmailUrlLabel: string | null;
  sourceEmailSubject: string | null;
  sourceEmailSender: string | null;
  sourceEmailMode: "explicit_auto" | "implicit_review" | null;
};

// Payment task links are nullable and not unique. Select one whole row per
// task so multiple links cannot multiply tasks or mix invoice and group IDs.
const qb = new QueryBuilder();
const royalty = qb.selectDistinctOn([royaltyPayments.taskId], {
  taskId: royaltyPayments.taskId, id: royaltyPayments.id,
}).from(royaltyPayments).where(isNotNull(royaltyPayments.taskId))
  .orderBy(royaltyPayments.taskId, royaltyPayments.createdAt, royaltyPayments.id).as("royalty");
const license = qb.selectDistinctOn([licenseFeePayments.taskId], {
  taskId: licenseFeePayments.taskId, id: licenseFeePayments.id,
}).from(licenseFeePayments).where(isNotNull(licenseFeePayments.taskId))
  .orderBy(licenseFeePayments.taskId, licenseFeePayments.createdAt, licenseFeePayments.id).as("license");
const invoice = qb.selectDistinctOn([mouPayments.invoiceTaskId], {
  taskId: mouPayments.invoiceTaskId, id: mouPayments.id, groupId: mouPayments.sharedMouGroupId,
}).from(mouPayments).where(isNotNull(mouPayments.invoiceTaskId))
  .orderBy(mouPayments.invoiceTaskId, mouPayments.createdAt, mouPayments.id).as("invoice");

const approvalProject = alias(projects, "approval_project");
const assigner = alias(user, "assigner");

const baseSelect = {
  lectioManaged: tasks.lectioManaged,
  id: tasks.id,
  createdBy: tasks.createdBy,
  projectId: tasks.projectId,
  title: tasks.title,
  description: tasks.description,
  status: tasks.status,
  priority: tasks.priority,
  dueDate: tasks.dueDate,
  isMilestone: tasks.isMilestone,
  rank: tasks.rank,
  isNextUp: tasks.isNextUp,
  blockedByTitle: sql<string | null>`(select predecessor.title from task_dependencies dependency join tasks predecessor on predecessor.id = dependency.depends_on_task_id where dependency.task_id = ${tasks.id} and predecessor.status <> 'done' order by predecessor.id limit 1)`,
  estimateHours: tasks.estimateHours,
  updatedAt: tasks.updatedAt,
  assignedTo: tasks.assignedTo,
  assigneeName: user.name,
  assignedBy: tasks.assignedBy,
  assignedByName: assigner.name,
  assignedAt: tasks.assignedAt,
  assignmentSource: tasks.assignmentSource,
  assignmentDeferredAt: tasks.assignmentDeferredAt,
  printRunId: tasks.printRunId,
  printPaymentId: tasks.printPaymentId,
  printPaymentStatus: printPayments.status,
  printWireRequestedAt: sql<Date | null>`${printPayments.wireRequestedAt}`,
  printPaymentDueDate: printPayments.dueDate,
  printPaymentNeededByDate: printPayments.neededByDate,
  royaltyPaymentId: royalty.id,
  licenseFeePaymentId: license.id,
  mouInvoicePaymentId: invoice.id,
  mouInvoiceSharedGroupId: invoice.groupId,
  printRunTitle: printRuns.title,
  printRunKind: printRuns.kind,
  printNumber: printRuns.printNumber,
  phaseId: tasks.phaseId,
  phaseName: phases.name,
  unitId: tasks.unitId,
  unitName: units.name,
  driveFolderId: tasks.driveFolderId,
  driveFolderName: tasks.driveFolderName,
  driveFolderUrl: tasks.driveFolderUrl,
  driveFileCount: sql<number>`(select count(*)::int from ${taskDriveFiles} where ${taskDriveFiles.taskId} = ${tasks.id})`,
  driveFileName: sql<string | null>`(
    select ${taskDriveFiles.name}
    from ${taskDriveFiles}
    where ${taskDriveFiles.taskId} = ${tasks.id}
    order by ${taskDriveFiles.createdAt} asc, ${taskDriveFiles.id} asc
    limit 1
  )`,
  driveFileUrl: sql<string | null>`(
    select ${taskDriveFiles.url}
    from ${taskDriveFiles}
    where ${taskDriveFiles.taskId} = ${tasks.id}
    order by ${taskDriveFiles.createdAt} asc, ${taskDriveFiles.id} asc
    limit 1
  )`,
  sourceRecurringTaskId: tasks.sourceRecurringTaskId,
  approvalAssignmentId: budgetApprovalAssignments.id,
  approvalRequestId: budgetApprovalAssignments.requestId,
  approvalDecision: budgetApprovalAssignments.decision,
  approvalRequestStatus: budgetApprovalRequests.status,
  approvalQuotationId: budgetApprovalRequests.partnerQuotationId,
  approvalPrintRunId: budgetApprovalRequests.printRunId,
  approvalProjectSlug: approvalProject.slug,
  hasEmailSource: sql<boolean>`exists (select 1 from ${taskEmailSources} where ${taskEmailSources.taskId} = ${tasks.id})`,
  sourceEmailSuggestionId: emailTaskSuggestions.id,
  sourceEmailThreadId: emailTaskSuggestions.threadId,
  sourceEmailUrl: emailTaskSuggestions.primaryUrl,
  sourceEmailUrlLabel: emailTaskSuggestions.primaryUrlLabel,
  sourceEmailSubject: emailTaskSuggestions.sourceSubject,
  sourceEmailSender: emailTaskSuggestions.sourceSender,
  sourceEmailMode: emailTaskSuggestions.mode,
};

function joinTaskDetails<T extends PgSelect>(query: T) {
  return query
    .leftJoin(user, eq(user.id, tasks.assignedTo))
    .leftJoin(printRuns, eq(printRuns.id, tasks.printRunId))
    .leftJoin(phases, eq(phases.id, tasks.phaseId))
    .leftJoin(units, eq(units.id, tasks.unitId))
    .leftJoin(assigner, eq(assigner.id, tasks.assignedBy))
    .leftJoin(printPayments, eq(printPayments.id, tasks.printPaymentId))
    // Both of these task links have unique indexes.
    .leftJoin(emailTaskSuggestions, eq(emailTaskSuggestions.createdTaskId, tasks.id))
    .leftJoin(budgetApprovalAssignments, eq(budgetApprovalAssignments.taskId, tasks.id))
    .leftJoin(budgetApprovalRequests, eq(budgetApprovalRequests.id, budgetApprovalAssignments.requestId))
    .leftJoin(approvalProject, eq(approvalProject.id, budgetApprovalRequests.projectId))
    .leftJoin(royalty, eq(royalty.taskId, tasks.id))
    .leftJoin(license, eq(license.taskId, tasks.id))
    .leftJoin(invoice, eq(invoice.taskId, tasks.id));
}

/** All tasks for a project, joined with assignee/phase/unit names. */
export async function getProjectTasks(
  projectId: string,
  printRunId?: string
): Promise<TaskRow[]> {
  return joinTaskDetails(db.select(baseSelect).from(tasks).$dynamic())
    .where(
      printRunId
        ? and(eq(tasks.projectId, projectId), eq(tasks.printRunId, printRunId))
        : eq(tasks.projectId, projectId)
    )
    .orderBy(asc(tasks.rank), asc(tasks.orderIndex), asc(tasks.createdAt));
}

export type PipelineData = {
  units: { id: string; name: string }[];
  phases: { id: string; name: string; color: string | null }[];
  cells: TaskRow[]; // per-chapter tasks (unitId + phaseId set)
};

/** Chapter × stage matrix data for the Pipeline view. */
export async function getProjectPipeline(
  projectId: string
): Promise<PipelineData> {
  const [unitRows, phaseRows, cellRows] = await Promise.all([
    db
      .select({ id: units.id, name: units.name })
      .from(units)
      .where(eq(units.projectId, projectId))
      .orderBy(asc(units.orderIndex)),
    db
      .select({ id: phases.id, name: phases.name, color: phases.color })
      .from(phases)
      .where(eq(phases.projectId, projectId))
      .orderBy(asc(phases.orderIndex)),
    joinTaskDetails(db.select(baseSelect).from(tasks).$dynamic())
      .where(
        and(eq(tasks.projectId, projectId), isNotNull(tasks.unitId))
      ),
  ]);
  return { units: unitRows, phases: phaseRows, cells: cellRows };
}

export type MyTaskRow = TaskRow & {
  projectSlug: string | null;
  projectTitle: string | null;
};

export type MyWorkTaskRow = MyTaskRow & {
  completedAt: Date | null;
  trackedSeconds: number;
};

export async function getTaskQueueStates() {
  return db.select({
    userId: taskQueues.userId,
    revision: taskQueues.revision,
    updatedAt: taskQueues.updatedAt,
    updatedByName: user.name,
  }).from(taskQueues).leftJoin(user, eq(user.id, taskQueues.updatedBy));
}

function assignedTaskRows() {
  return joinTaskDetails(db.select({
    ...baseSelect,
    projectSlug: projects.slug,
    projectTitle: projects.title,
  }).from(tasks).$dynamic())
    .leftJoin(projects, eq(projects.id, tasks.projectId));
}

function myWorkBase() {
  return db.select({
    ...baseSelect,
    projectSlug: projects.slug,
    projectTitle: projects.title,
    completedAt: tasks.completedAt,
    trackedSeconds: sql<number>`coalesce((
      select sum(${timeEntries.durationSeconds})
      from ${timeEntries}
      where ${timeEntries.taskId} = ${tasks.id}
    ), 0)::int`,
  }).from(tasks).$dynamic()
    .leftJoin(projects, eq(projects.id, tasks.projectId));
}

/** A user's open tasks (not done) across all projects + standalone, rank-ordered. */
export async function getMyTasks(userId: string): Promise<MyTaskRow[]> {
  return assignedTaskRows()
    .where(and(eq(tasks.assignedTo, userId), sql`${tasks.status} <> 'done'`))
    .orderBy(asc(tasks.rank), asc(tasks.dueDate), asc(tasks.id));
}

const myWorkRecentDoneSince = () =>
  new Date(Date.now() - MY_WORK_RECENT_DONE_DAYS * 86_400_000);

/**
 * A user's full personal-work surface: every open task plus recently completed
 * work for the board and daily progress recap.
 */
export async function getMyWorkTasks(
  userId: string,
  recentDoneSince = myWorkRecentDoneSince()
): Promise<MyWorkTaskRow[]> {
  return joinTaskDetails(myWorkBase())
    .where(
      and(
        eq(tasks.assignedTo, userId),
        or(
          ne(tasks.status, "done"),
          and(eq(tasks.status, "done"), gte(tasks.completedAt, recentDoneSince))
        )
      )
    )
    .orderBy(asc(tasks.rank), asc(tasks.dueDate), asc(tasks.id));
}

/**
 * Tasks matching every search word that My Work does not already list: older
 * done work, tasks assigned to someone else, and unassigned tasks. Members see
 * project tasks and their own standalone tasks; managers see every task.
 */
export async function searchTasksOutsideMyWork({
  userId,
  canManage,
  terms,
  limit,
}: {
  userId: string;
  canManage: boolean;
  terms: string[];
  limit: number;
}): Promise<MyWorkTaskRow[]> {
  if (terms.length === 0) return [];
  const patterns = terms.map((term) => `%${escapeLikePattern(term)}%`);
  const titleMatch = and(...patterns.map((pattern) => ilike(tasks.title, pattern)));
  const order = [
    // Own tasks first: splitOtherTaskResults relies on this for "Assigned to me".
    sql`case when ${tasks.assignedTo} = ${userId} then 0 else 1 end`,
    sql`case when ${tasks.status} <> 'done' then 0 else 1 end`,
    sql`case when ${titleMatch} then 0 else 1 end`,
    desc(sql`coalesce(${tasks.completedAt}, ${tasks.updatedAt})`),
    asc(tasks.id)
  ];
  // Filter and rank first so only the limited page needs full task details.
  const matches = db.select({ id: tasks.id }).from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(
      and(
        ...patterns.map(
          (pattern) =>
            or(
              ilike(tasks.title, pattern),
              ilike(tasks.description, pattern),
              ilike(projects.title, pattern)
            )!
        ),
        canManage
          ? undefined
          : or(
              isNotNull(tasks.projectId),
              eq(tasks.assignedTo, userId),
              eq(tasks.createdBy, userId)
            ),
        // The complement of getMyWorkTasks, written null-safe for unassigned rows.
        or(
          sql`${tasks.assignedTo} is distinct from ${userId}`,
          and(
            eq(tasks.status, "done"),
            or(isNull(tasks.completedAt), lt(tasks.completedAt, myWorkRecentDoneSince()))
          )
        )
      )
    )
    .orderBy(...order)
    .limit(limit)
    .as("matches");
  return joinTaskDetails(myWorkBase().innerJoin(matches, eq(matches.id, tasks.id)))
    .orderBy(...order);
}

/** All open (not-done) assigned tasks across the team, for the workload view. */
export async function getOpenAssignedTasks(): Promise<MyTaskRow[]> {
  return assignedTaskRows()
    .where(and(sql`${tasks.assignedTo} is not null`, sql`${tasks.status} <> 'done'`))
    .orderBy(asc(tasks.rank), asc(tasks.dueDate), asc(tasks.id));
}

export type TaskComment = {
  id: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  userId: string | null;
  authorName: string | null;
  authorImage: string | null;
};

/** Comments on a task, oldest first, joined with author name/avatar. */
export async function getTaskComments(taskId: string): Promise<TaskComment[]> {
  return db
    .select({
      id: taskComments.id,
      content: taskComments.content,
      createdAt: taskComments.createdAt,
      updatedAt: taskComments.updatedAt,
      userId: taskComments.userId,
      authorName: user.name,
      authorImage: user.image,
    })
    .from(taskComments)
    .leftJoin(user, eq(user.id, taskComments.userId))
    .where(eq(taskComments.taskId, taskId))
    .orderBy(asc(taskComments.createdAt));
}

/** Standalone (project-less) tasks created by / assigned to a user. */
export async function getStandaloneTasks(userId: string): Promise<TaskRow[]> {
  return joinTaskDetails(db.select(baseSelect).from(tasks).$dynamic())
    .where(and(isNull(tasks.projectId), eq(tasks.assignedTo, userId)))
    .orderBy(asc(tasks.rank), asc(tasks.dueDate), asc(tasks.id));
}

export type WeeklyCount = { week: string; count: number };

/** Tasks completed per ISO week over the last `weeks` (team-wide or one project). */
export async function weeklyTaskCompletions(
  projectId?: string,
  weeks = 10
): Promise<WeeklyCount[]> {
  return db
    .select({
      week: sql<string>`to_char(date_trunc('week', ${tasks.completedAt}), 'YYYY-MM-DD')`,
      count: sql<number>`count(*)::int`,
    })
    .from(tasks)
    .where(
      and(
        sql`${tasks.completedAt} is not null`,
        sql`${tasks.completedAt} >= now() - (${weeks} * interval '1 week')`,
        projectId ? eq(tasks.projectId, projectId) : sql`true`
      )
    )
    .groupBy(sql`date_trunc('week', ${tasks.completedAt})`)
    .orderBy(sql`date_trunc('week', ${tasks.completedAt})`);
}

export type DependencyEdge = {
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  dependsOnTaskId: string;
  blockedByTitle: string;
  blockedByStatus: string;
  blockedByDueDate: string | null;
};

/** Dated milestone tasks across all projects (for portfolio timeline diamonds). */
export async function listProjectMilestones(): Promise<
  { projectId: string; title: string; dueDate: string }[]
> {
  const rows = await db
    .select({
      projectId: tasks.projectId,
      title: tasks.title,
      dueDate: tasks.dueDate,
    })
    .from(tasks)
    .where(and(eq(tasks.isMilestone, true), isNotNull(tasks.dueDate)));
  return rows.filter(
    (r): r is { projectId: string; title: string; dueDate: string } =>
      r.projectId !== null && r.dueDate !== null
  );
}

/** Dependency edges for a project's tasks (dependent → predecessor details). */
export async function getProjectDependencyEdges(
  projectId: string
): Promise<DependencyEdge[]> {
  const dep = alias(tasks, "dep");
  return db
    .select({
      taskId: tasks.id,
      taskTitle: tasks.title,
      taskStatus: tasks.status,
      dependsOnTaskId: taskDependencies.dependsOnTaskId,
      blockedByTitle: dep.title,
      blockedByStatus: dep.status,
      blockedByDueDate: dep.dueDate,
    })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
    .innerJoin(dep, eq(dep.id, taskDependencies.dependsOnTaskId))
    .where(eq(tasks.projectId, projectId));
}

export type TeamLoadPerson = {
  userId: string;
  name: string;
  open: number;
  overdue: number;
  soon: number;
  estHours: number;
  weeklyHours: number;
  /** Actual tracked seconds over the last 7 days (0 if none). */
  trackedSeconds: number;
};

/**
 * Per-person open-task load + capacity for the Team-load / Workload views. Returns
 * a row for EVERY active (non-bot) user — including those with zero open tasks, so
 * they are valid reassignment targets — plus any inactive assignee who still holds
 * open tasks. "soon" = due within 7 days (and not overdue).
 */
export async function getTeamLoad(): Promise<TeamLoadPerson[]> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [openTasks, capacities, tracked] = await Promise.all([
    getOpenAssignedTasks(),
    db
      .select({ userId: user.id, name: user.name, weeklyHours: user.weeklyHours })
      .from(user)
      .where(and(eq(user.isBot, false), eq(user.isActive, true)))
      .orderBy(asc(user.name)),
    getTeamTrackedSeconds(since),
  ]);

  const byUser = new Map<string, TeamLoadPerson>();
  for (const c of capacities) {
    byUser.set(c.userId, {
      userId: c.userId,
      name: c.name,
      open: 0,
      overdue: 0,
      soon: 0,
      estHours: 0,
      weeklyHours: c.weeklyHours,
      trackedSeconds: tracked.get(c.userId) ?? 0,
    });
  }
  for (const t of openTasks) {
    if (!t.assignedTo) continue;
    let e = byUser.get(t.assignedTo);
    if (!e) {
      e = {
        userId: t.assignedTo,
        name: t.assigneeName ?? "Unknown",
        open: 0,
        overdue: 0,
        soon: 0,
        estHours: 0,
        weeklyHours: 0,
        trackedSeconds: tracked.get(t.assignedTo) ?? 0,
      };
      byUser.set(t.assignedTo, e);
    }
    e.open += 1;
    e.estHours += Number(t.estimateHours ?? 0);
    const d = daysUntil(t.dueDate);
    if (d !== null && d < 0) e.overdue += 1;
    else if (d !== null && d <= 7) e.soon += 1;
  }
  return [...byUser.values()];
}

export type OpenTaskBlocker = { blockedByTitle: string; blockedByStatus: string };

/**
 * My Work scopes the blocked tasks to one assignee. The blocking dependency
 * can belong to anyone. Workload needs the whole team.
 */
export async function getOpenTaskBlockers(assigneeId?: string): Promise<Map<string, OpenTaskBlocker>> {
  const dep = alias(tasks, "dep");
  const rows = await db
    .select({
      taskId: tasks.id,
      blockedByTitle: dep.title,
      blockedByStatus: dep.status,
    })
    .from(taskDependencies)
    .innerJoin(tasks, eq(tasks.id, taskDependencies.taskId))
    .innerJoin(dep, eq(dep.id, taskDependencies.dependsOnTaskId))
    .where(and(
      sql`${tasks.status} <> 'done'`,
      sql`${dep.status} <> 'done'`,
      assigneeId === undefined ? undefined : eq(tasks.assignedTo, assigneeId)
    ));

  const map = new Map<string, OpenTaskBlocker>();
  for (const r of rows) {
    if (!map.has(r.taskId)) {
      map.set(r.taskId, {
        blockedByTitle: r.blockedByTitle,
        blockedByStatus: r.blockedByStatus,
      });
    }
  }
  return map;
}
