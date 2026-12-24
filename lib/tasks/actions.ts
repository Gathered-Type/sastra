"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";

import { requireRole, requireUser } from "@/lib/auth/operation-actor";
import { requireProjectCapability, requireProjectRecord, requireTaskEdit } from "@/lib/auth/operation-project";
import { db } from "@/lib/db";
import {
  phases,
  printRuns,
  taskDependencies,
  taskDriveFiles,
  tasks,
  user as users,
} from "@/lib/db/schema";
import { assertTaskAccess, taskEditPredicate } from "./access";
import { isUndatedTeammateRequest } from "./assignment";
import { assertCompleteTaskQueue, assertQueueRevision } from "./queue";
import { lockTaskQueues, nextTaskRank, touchTaskQueue } from "./queue-service";
import { logActivity } from "@/lib/activity/log";
import { insertTaskRow, revalidateForTask } from "./create";
import { clearTaskDueDateNotifications } from "./due-date-notifications";
import {
  assertOrdinaryTask, assertSourceControlledStatusAction, lockEditableTask,
  changeTaskStatus, changeTaskAssignee, changeTaskFields, type TaskChanges,
} from "./changes";

const createSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  printRunId: z.string().uuid().nullable().optional(),
  phaseId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1, "Title is required").max(300),
  description: z.string().trim().optional(),
  assignedTo: z.string().nullable().optional(),
  dueDate: z.string().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  status: z.enum(["todo", "in_progress", "review", "done"]).default("todo"),
  isMilestone: z.boolean().optional(),
  isNextUp: z.boolean().default(false),
  estimateHours: z.coerce.number().min(0).max(9999).optional(),
  driveFolderId: z.string().max(200).nullable().optional(),
  driveFolderName: z.string().max(500).nullable().optional(),
  driveFolderUrl: z.string().url().max(2000).nullable().optional(),
  driveFiles: z
    .array(
      z.object({
        driveFileId: z.string().min(1).max(200),
        name: z.string().min(1).max(500),
        mimeType: z.string().max(200).nullable(),
        iconUrl: z.string().max(1000).nullable(),
        url: z.string().url().max(2000),
      })
    )
    .max(20)
    .default([]),
});

export type TaskFormState = {
  error?: string;
  warning?: string;
  ok?: boolean;
  id?: string;
  title?: string;
  projectId?: string | null;
  assignedTo?: string | null;
  driveFileCount?: number;
};

export async function createTask(
  _prev: TaskFormState,
  formData: FormData
): Promise<TaskFormState> {
  const { user } = await requireUser();
  const source = formData.get("sourceMessageId");
  if (source) await requireRole("manager");
  const sourceMessageId = source ? z.uuid().parse(source) : undefined;
  let driveFiles: unknown = [];
  try {
    driveFiles = JSON.parse(String(formData.get("driveFiles") ?? "[]"));
  } catch {
    return { error: "The selected Drive attachments are invalid." };
  }

  const raw = {
    projectId: (formData.get("projectId") as string) || null,
    printRunId: (formData.get("printRunId") as string) || null,
    phaseId: (formData.get("phaseId") as string) || null,
    title: formData.get("title"),
    description: (formData.get("description") as string) || undefined,
    assignedTo: (formData.get("assignedTo") as string) || null,
    dueDate: (formData.get("dueDate") as string) || undefined,
    priority: (formData.get("priority") as string) || undefined,
    status: (formData.get("status") as string) || undefined,
    isMilestone: formData.get("isMilestone") === "on",
    isNextUp: formData.get("isNextUp") === "true",
    estimateHours: (formData.get("estimateHours") as string) || undefined,
    driveFolderId: (formData.get("driveFolderId") as string) || undefined,
    driveFolderName: (formData.get("driveFolderName") as string) || undefined,
    driveFolderUrl: (formData.get("driveFolderUrl") as string) || undefined,
    driveFiles,
  };
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const d = parsed.data;
  if (d.isNextUp || (d.assignedTo && d.assignedTo !== user.id)) await requireProjectCapability(d.projectId, "tasks.manage");
  if (d.isNextUp && !d.assignedTo) return { error: "Choose an assignee for Next up." };
  if (d.isNextUp && d.status === "done") return { error: "Next up is for unfinished work." };
  if (d.assignedTo) {
    const [assignee] = await db.select({ active: users.isActive, bot: users.isBot }).from(users).where(eq(users.id, d.assignedTo));
    if (!assignee?.active || assignee.bot) return { error: "Choose an active teammate." };
  }

  for (const [table, recordId] of [[phases, d.phaseId], [printRuns, d.printRunId]] as const) {
    if (!recordId) continue;
    const [parent] = await db.select({ projectId: table.projectId }).from(table).where(eq(table.id, recordId)).limit(1);
    if (!parent || parent.projectId !== d.projectId) return { error: "Choose a stage or print run from this project." };
  }

  const id = await insertTaskRow(
    {
      projectId: d.projectId ?? null,
      printRunId: d.printRunId ?? null,
      phaseId: d.phaseId ?? null,
      title: d.title,
      description: d.description,
      assignedTo: d.assignedTo ?? null,
      dueDate: d.dueDate || null,
      priority: d.priority,
      status: d.status,
      isMilestone: d.isMilestone ?? false,
      isNextUp: d.isNextUp,
      estimateHours: d.estimateHours != null ? String(d.estimateHours) : null,
      driveFolderId: d.driveFolderId ?? null,
      driveFolderName: d.driveFolderName ?? null,
      driveFolderUrl: d.driveFolderUrl ?? null,
    },
    {
      actorId: user.id,
      sourceMessageId,
      activitySummary: `Created task "${d.title}"`,
      assignmentSource: "direct",
      revalidate: false,
    }
  );
  let warning: string | undefined;
  try {
    if (d.driveFiles.length > 0) {
      await db
        .insert(taskDriveFiles)
        .values(
          d.driveFiles.map((file) => ({
            taskId: id,
            driveFileId: file.driveFileId,
            name: file.name,
            mimeType: file.mimeType,
            iconUrl: file.iconUrl,
            url: file.url,
            addedBy: user.id,
          }))
        )
        .onConflictDoNothing();
    }
  } catch {
    warning =
      "Task created, but its Drive attachments could not be linked. Open the task to try again.";
  }
  await revalidateForTask(d.projectId ?? null);
  return {
    ok: true,
    warning,
    id,
    title: d.title,
    projectId: d.projectId ?? null,
    assignedTo: d.assignedTo ?? null,
    driveFileCount: warning ? 0 : d.driveFiles.length,
  };
}

/** Replace a task's "blocked by" predecessors (self-references ignored). */
export async function setTaskDependencies(
  taskId: string,
  dependsOnIds: string[]
) {
  const { user, task: authorizedTask } = await requireTaskEdit(taskId);
  await assertOrdinaryTask(taskId);
  const clean = [...new Set(dependsOnIds)].filter((id) => id && id !== taskId);
  const t = await db.transaction(async (tx) => {
    await lockEditableTask(tx, taskId, authorizedTask);
    const task = await assertTaskAccess(taskId, user, "edit", tx);
    // Dependency titles are shown with this task; do not link inaccessible work.
    for (const predecessorId of clean) {
      await assertTaskAccess(predecessorId, user, "read", tx, "share");
    }
    await tx.delete(taskDependencies).where(eq(taskDependencies.taskId, taskId));
    if (clean.length > 0) {
      await tx
        .insert(taskDependencies)
        .values(clean.map((dependsOnTaskId) => ({ taskId, dependsOnTaskId })))
        .onConflictDoNothing();
    }
    return task;
  });
  await revalidateForTask(t?.projectId ?? null);
}

export async function updateTaskStatus(taskId: string, status: string) {
  return changeTaskStatus(await requireTaskEdit(taskId), taskId, status);
}

export async function assignTask(taskId: string, userId: string | null) {
  const context = await requireProjectRecord("task", taskId, "tasks.manage");
  return changeTaskAssignee(context, taskId, userId);
}

/** Personal planning only: never change ownership, deadlines, or shared order. */
export async function setTaskAssignmentDeferred(
  taskId: string,
  deferred: boolean,
  expectedAssignedAt: string | null,
) {
  const { user } = await requireUser();
  taskId = z.string().uuid().parse(taskId);
  deferred = z.boolean().parse(deferred);
  const assignedAt = z.string().datetime().nullable().parse(expectedAssignedAt);
  const [current] = await db.select({
    assignedTo: tasks.assignedTo, assignedBy: tasks.assignedBy,
    assignmentSource: tasks.assignmentSource, dueDate: tasks.dueDate,
    status: tasks.status, isNextUp: tasks.isNextUp, lectioManaged: tasks.lectioManaged,
  }).from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!current || current.assignedTo !== user.id || !isUndatedTeammateRequest(current) || current.isNextUp) {
    throw new Error("Only your undated teammate tasks can move to Later. Refresh My Work and try again.");
  }
  await assertOrdinaryTask(taskId);
  await assertSourceControlledStatusAction(taskId);
  const [row] = await db.update(tasks).set({
    assignmentDeferredAt: deferred ? new Date() : null,
  }).where(and(
    eq(tasks.id, taskId),
    eq(tasks.assignedTo, user.id),
    ne(tasks.assignedBy, user.id),
    eq(tasks.assignmentSource, "direct"),
    eq(tasks.lectioManaged, false),
    eq(tasks.status, "todo"),
    isNull(tasks.dueDate),
    eq(tasks.isNextUp, false),
    assignedAt ? eq(tasks.assignedAt, new Date(assignedAt)) : isNull(tasks.assignedAt),
  )).returning({ assignmentDeferredAt: tasks.assignmentDeferredAt });
  if (!row) throw new Error("This task changed. Refresh My Work and try again.");
  revalidatePath("/dashboard");
  revalidatePath("/tasks");
  return row;
}

export async function updateTaskFields(taskId: string, fields: TaskChanges) {
  return changeTaskFields(await requireTaskEdit(taskId), taskId, fields);
}

const moveProjectSchema = z.object({
  projectId: z.string().uuid().nullable(),
});

export async function moveTaskToProject(
  taskId: string,
  input: z.infer<typeof moveProjectSchema>
) {
  const { user, task: sourceTask } = await requireTaskEdit(taskId);
  await assertOrdinaryTask(taskId);
  await assertSourceControlledStatusAction(taskId);
  const data = moveProjectSchema.parse(input);
  const ownWork = sourceTask.assignedTo === user.id || (!sourceTask.assignedTo && sourceTask.createdBy === user.id);
  if (!ownWork) await requireProjectCapability(data.projectId, "tasks.manage");
  const [before] = await db
    .select({
      projectId: tasks.projectId,
      printPaymentId: tasks.printPaymentId,
      title: tasks.title,
    })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!before) return { error: "Task not found." };
  if ((before.projectId ?? null) === data.projectId) return {};
  if (before.printPaymentId) {
    return { error: "Printer payment tasks stay with their payment project." };
  }

  await db.transaction(async (tx) => {
    await lockEditableTask(tx, taskId, sourceTask);
    await tx
      .delete(taskDependencies)
      .where(
        or(
          eq(taskDependencies.taskId, taskId),
          eq(taskDependencies.dependsOnTaskId, taskId)
        )
      );
    await tx
      .update(tasks)
      .set({
        projectId: data.projectId,
        isNextUp: false,
        printRunId: null,
        phaseId: null,
        unitId: null,
        podcastStage: null,
        updatedAt: new Date(),
      })
      .where(eq(tasks.id, taskId));
  });

  await logActivity({
    actorId: user.id,
    projectId: data.projectId,
    entityType: "task",
    entityId: taskId,
    action: "move",
    summary: data.projectId
      ? `Moved task "${before.title}" to this project`
      : `Moved task "${before.title}" out of its project`,
  });
  await revalidateForTask(before.projectId ?? null);
  if (data.projectId !== before.projectId) await revalidateForTask(data.projectId);
  return {};
}

export async function deleteTask(taskId: string) {
  const { user, task: authorizedTask } = await requireTaskEdit(taskId);
  await assertOrdinaryTask(taskId);
  await assertSourceControlledStatusAction(taskId);
  const row = await db.transaction(async (tx) => {
    await lockEditableTask(tx, taskId, authorizedTask);
    const [deleted] = await tx
    .delete(tasks)
    .where(taskEditPredicate(taskId, user))
    .returning({ projectId: tasks.projectId });
    return deleted;
  });
  if (!row) throw new Error("Task not found or access denied.");
  await clearTaskDueDateNotifications([taskId]);
  await revalidateForTask(row?.projectId ?? null);
}

/** Set a task's importance rank (PM drag-to-prioritize a person's queue). */
export async function reorderUserTasks(assigneeId: string, orderedTaskIds: string[], expectedRevision: number) {
  const { user } = await requireRole("manager");
  z.object({ assigneeId: z.string().min(1), ids: z.array(z.string().uuid()).max(10000), revision: z.number().int().nonnegative() })
    .parse({ assigneeId, ids: orderedTaskIds, revision: expectedRevision });
  const queue = await db.transaction(async (tx) => {
    const queues = await lockTaskQueues(tx, [assigneeId]);
    assertQueueRevision(queues.get(assigneeId)!.revision, expectedRevision);
    const current = await tx.select({ id: tasks.id }).from(tasks)
      .where(and(eq(tasks.assignedTo, assigneeId), ne(tasks.status, "done"))).for("update");
    assertCompleteTaskQueue(current.map(task => task.id), orderedTaskIds);
    // The entire queue is locked and validated. Ordinality is one-based.
    if (orderedTaskIds.length) {
      await tx.update(tasks)
        .set({ rank: sql`ordering.position - 1` })
        .from(sql`unnest(${sql.param(orderedTaskIds)}::uuid[]) with ordinality as ordering(task_id, position)`)
        .where(sql`${tasks.id} = ordering.task_id and ${tasks.rank} <> ordering.position - 1`);
    }
    return touchTaskQueue(tx, assigneeId, user.id);
  });
  revalidatePath("/workload");
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  return queue;
}

/** Selection changes only queue intent, never status, deadlines, or task activity. */
export async function setTaskNextUp(taskId: string, isNextUp: boolean, expectedRevision?: number) {
  const { user, projectId } = await requireProjectRecord("task", taskId, "tasks.manage");
  z.object({ taskId: z.string().uuid(), isNextUp: z.boolean(), expectedRevision: z.number().int().nonnegative().optional() })
    .parse({ taskId, isNextUp, expectedRevision });
  const result = await db.transaction(async (tx) => {
    const [before] = await tx.select({ assignedTo: tasks.assignedTo }).from(tasks).where(eq(tasks.id, taskId));
    if (!before?.assignedTo) throw new Error("Assign this task before adding it to Next up.");
    const queues = await lockTaskQueues(tx, [before.assignedTo]);
    assertQueueRevision(queues.get(before.assignedTo)!.revision, expectedRevision);
    const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
    if (!task || task.projectId !== projectId || task.assignedTo !== before.assignedTo || task.status === "done") throw new Error("This assignment changed. Refresh and try again.");
    const rank = isNextUp !== task.isNextUp ? await nextTaskRank(tx, task.assignedTo) : task.rank;
    await tx.update(tasks).set({ isNextUp, rank }).where(eq(tasks.id, taskId));
    const queue = await touchTaskQueue(tx, task.assignedTo, user.id);
    return { isNextUp, rank, queue };
  });
  revalidatePath("/workload");
  revalidatePath("/tasks");
  revalidatePath("/dashboard");
  return result;
}
