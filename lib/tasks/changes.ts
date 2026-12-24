import "server-only";

import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { logActivity } from "@/lib/activity/log";
import { requireRole } from "@/lib/auth/guards";
import { can } from "@/lib/auth/policy";
import { requireProjectCapability } from "@/lib/auth/project-access";
import { db, type Db } from "@/lib/db";
import {
  budgetApprovalAssignments, licenseFeePayments, mouPayments, royaltyPayments, tasks, user as users,
} from "@/lib/db/schema";
import { assertPodcastTaskDependenciesComplete, notifyReadyEpisodeStages } from "@/lib/episodes/workflow-service";
import { formatDate } from "@/lib/format";
import { clearOverdueNotifications } from "@/lib/notifications";
import { advanceChapterAfterDone, type TaskHandoff } from "@/lib/projects/pipeline";
import { taskEditPredicate } from "./access";
import { taskAssignmentFields } from "./assignment";
import { notifyAssignment, revalidateForTask } from "./create";
import { clearTaskDueDateNotifications, reconcileTaskDueDateChange } from "./due-date-notifications";
import { lockTaskQueues, nextTaskRank, touchTaskQueue } from "./queue-service";
import { isAutoStartEnabled, startTimerFor, stopTimerFor } from "./time-service";

type Actor = { id: string; role?: string | null };
type EditContext = {
  user: Actor;
  task: { projectId: string | null; assignedTo: string | null; createdBy: string | null; updated?: Date };
};

const STATUS_LABEL: Record<string, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};

/** A concurrent move/reassignment must not carry permission into another project. */
export async function lockEditableTask(
  tx: Pick<Db, "select">,
  taskId: string,
  expected: EditContext["task"]
) {
  const [current] = await tx.select({ projectId: tasks.projectId, assignedTo: tasks.assignedTo, createdBy: tasks.createdBy, updated: tasks.updatedAt })
    .from(tasks).where(eq(tasks.id, taskId)).for("update");
  if (!current || current.projectId !== expected.projectId || current.assignedTo !== expected.assignedTo || current.createdBy !== expected.createdBy ||
      (expected.updated && current.updated.getTime() !== expected.updated.getTime())) {
    throw new Error("This task changed. Refresh and try again.");
  }
}

export async function assertOrdinaryTask(taskId: string, allowInvoiceDate = false) {
  if (!allowInvoiceDate) {
    const [payment] = await db.select({ id: mouPayments.id }).from(mouPayments)
      .where(and(eq(mouPayments.invoiceTaskId, taskId), isNotNull(mouPayments.sharedMouGroupId))).limit(1);
    if (payment) throw new Error("Invoice tasks are managed from the payment schedule. Sending the invoice completes the task.");
  }
  const [approval] = await db
    .select({ id: budgetApprovalAssignments.id })
    .from(budgetApprovalAssignments)
    .where(eq(budgetApprovalAssignments.taskId, taskId))
    .limit(1);
  if (approval) {
    throw new Error(
      "Budget approval tasks can only be resolved with Approve or Request changes."
    );
  }
}

export async function assertSourceControlledStatusAction(taskId: string) {
  const [task] = await db.select({ printPaymentId: tasks.printPaymentId, lectioManaged: tasks.lectioManaged })
    .from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (task?.lectioManaged) throw new Error("Translation status and removal are managed in Lectio. Open the connected project to change them.");
  if (task?.printPaymentId) {
    throw new Error("Printer payment tasks follow the payment on the Print tab.");
  }
  const [royalty, license] = await Promise.all([
    db.select({ id: royaltyPayments.id }).from(royaltyPayments)
      .where(eq(royaltyPayments.taskId, taskId)).limit(1),
    db.select({ id: licenseFeePayments.id }).from(licenseFeePayments)
      .where(eq(licenseFeePayments.taskId, taskId)).limit(1),
  ]);
  if (royalty[0] || license[0]) {
    throw new Error("Payment tasks are completed by marking the linked payment paid.");
  }
  const [invoice] = await db.select({ id: mouPayments.id }).from(mouPayments)
    .where(eq(mouPayments.invoiceTaskId, taskId)).limit(1);
  if (invoice) throw new Error("Invoice tasks are completed by sending the linked invoice.");
}

async function linkedOutgoingPayment(taskId: string) {
  const [royalty, license] = await Promise.all([
    db.select({ id: royaltyPayments.id }).from(royaltyPayments)
      .where(eq(royaltyPayments.taskId, taskId)).limit(1),
    db.select({ id: licenseFeePayments.id }).from(licenseFeePayments)
      .where(eq(licenseFeePayments.taskId, taskId)).limit(1),
  ]);
  return { royaltyId: royalty[0]?.id, licenseId: license[0]?.id };
}

export async function changeTaskStatus({ user, task: authorizedTask }: EditContext, taskId: string, status: string) {
  await assertOrdinaryTask(taskId);
  await assertSourceControlledStatusAction(taskId);
  const s = z
    .enum(["todo", "in_progress", "review", "done"])
    .parse(status);
  if (s !== "todo") {
    const [task] = await db
      .select({ podcastStage: tasks.podcastStage })
      .from(tasks)
      .where(eq(tasks.id, taskId))
      .limit(1);
    if (task?.podcastStage) {
      await assertPodcastTaskDependenciesComplete(taskId);
    }
  }
  const row = await db.transaction(async (tx) => {
    await lockEditableTask(tx, taskId, authorizedTask);
    const [updated] = await tx
    .update(tasks)
    .set({
      status: s,
      ...(s === "done" ? { isNextUp: false } : {}),
      completedAt: s === "done" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(taskEditPredicate(taskId, user))
    .returning({
      projectId: tasks.projectId,
      title: tasks.title,
      assignedTo: tasks.assignedTo,
    });
    return updated;
  });
  if (!row) throw new Error("Task not found or access denied.");
  let notificationsChanged = false;
  let handoff: TaskHandoff | null = null;
  if (row) {
    await logActivity({
      actorId: user.id,
      projectId: row.projectId,
      entityType: "task",
      entityId: taskId,
      action: "status",
      summary: `Moved "${row.title}" to ${STATUS_LABEL[s] ?? s}`,
    });
    // Auto timer: only when the person doing the work moves their own task.
    if (row.assignedTo === user.id) {
      if (s === "in_progress") {
        if (await isAutoStartEnabled(user.id)) {
          await startTimerFor(user.id, taskId, "auto");
        }
      } else {
        // Left "in progress" — stop this user's running timer if it's on this task.
        await stopTimerFor(user.id, taskId);
      }
    }
    if (s === "done") {
      // Completing a chapter's stage advances it to the next coordinator, and
      // any "task overdue" notification for it is now stale — clear it.
      handoff = await advanceChapterAfterDone(taskId, user.id);
      notificationsChanged = (await clearOverdueNotifications(taskId)) > 0;
      await notifyReadyEpisodeStages(taskId, user.id);
    }
  }
  await revalidateForTask(row?.projectId ?? null);
  return { notificationsChanged, handoff };
}

export async function changeTaskAssignee(
  { user, projectId, expected }: { user: Actor; projectId: string | null; expected?: EditContext["task"] },
  taskId: string, userId: string | null,
) {
  const [source] = await db.select({ managed: tasks.lectioManaged }).from(tasks).where(eq(tasks.id, taskId));
  if (source?.managed) throw new Error("Assign translation work in Lectio so its workflow permissions stay in sync.");
  await assertOrdinaryTask(taskId);
  const payment = await linkedOutgoingPayment(taskId);
  if ((payment.royaltyId || payment.licenseId) && !can(user, "tasks.manage")) await requireRole("manager");
  const [before] = await db
    .select({ assignedTo: tasks.assignedTo })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  const row = await db.transaction(async (tx) => {
    await lockTaskQueues(tx, [before?.assignedTo ?? null, userId]);
    if (expected) await lockEditableTask(tx, taskId, expected);
    const [current] = await tx.select({ assignedTo: tasks.assignedTo, projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, taskId)).for("update");
    if (!current || current.assignedTo !== before?.assignedTo || current.projectId !== projectId) throw new Error("This assignment changed. Refresh and try again.");
    if (userId) {
      const [assignee] = await tx.select({ active: users.isActive, bot: users.isBot }).from(users).where(eq(users.id, userId));
      if (!assignee?.active || assignee.bot) throw new Error("Choose an active teammate.");
    }
    const rank = await nextTaskRank(tx, userId);
    const [updated] = await tx.update(tasks)
      .set({ assignedTo: userId, ...(before?.assignedTo !== userId ? { rank, isNextUp: false, ...taskAssignmentFields(user.id, userId, "direct") } : {}), updatedAt: new Date() })
      .where(eq(tasks.id, taskId))
      .returning({ projectId: tasks.projectId });
    if (payment.royaltyId) await tx.update(royaltyPayments)
      .set({ assigneeId: userId }).where(eq(royaltyPayments.id, payment.royaltyId));
    if (payment.licenseId) await tx.update(licenseFeePayments)
      .set({ assigneeId: userId }).where(eq(licenseFeePayments.id, payment.licenseId));
    const revisions: Record<string, number> = {};
    if (before?.assignedTo !== userId) {
      const source = await touchTaskQueue(tx, before?.assignedTo ?? null, user.id);
      const target = await touchTaskQueue(tx, userId, user.id);
      if (source) revisions[source.userId] = source.revision;
      if (target) revisions[target.userId] = target.revision;
    }
    return { ...updated, revisions };
  });
  if (before && before.assignedTo !== userId) {
    await clearTaskDueDateNotifications([taskId]);
  }
  await notifyAssignment(taskId, userId, user.id);
  await revalidateForTask(row?.projectId ?? null);
  return row.revisions;
}

const updateFieldsSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().nullable().optional(),
  dueDate: z.union([z.string().date(), z.literal(""), z.null()]).optional(),
  assignedTo: z.string().nullable().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  isMilestone: z.boolean().optional(),
});

export type TaskChanges = z.infer<typeof updateFieldsSchema>;

export async function changeTaskFields(
  { user, task: authorizedTask }: EditContext,
  taskId: string,
  fields: TaskChanges
) {
  const f = updateFieldsSchema.parse(fields);
  await assertOrdinaryTask(taskId, Object.keys(f).every((key) => key === "dueDate"));
  const payment = f.assignedTo !== undefined ? await linkedOutgoingPayment(taskId) : null;
  if (payment?.royaltyId || payment?.licenseId) await requireRole("manager");
  const [before] = await db
    .select({ dueDate: tasks.dueDate, assignedTo: tasks.assignedTo, projectId: tasks.projectId, lectioManaged: tasks.lectioManaged })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!before) throw new Error("Task not found.");
  if (f.assignedTo !== undefined && f.assignedTo !== before.assignedTo && before.lectioManaged) throw new Error("Assign translation work in Lectio so its workflow permissions stay in sync.");
  if (f.assignedTo !== undefined && f.assignedTo !== before.assignedTo) {
    await requireProjectCapability(before.projectId, "tasks.manage");
  }
  const row = await db.transaction(async (tx) => {
    await lockEditableTask(tx, taskId, authorizedTask);
    const assignmentChanged = f.assignedTo !== undefined && f.assignedTo !== before.assignedTo;
    if (assignmentChanged) {
      await lockTaskQueues(tx, [before.assignedTo, f.assignedTo ?? null]);
      const [current] = await tx.select({ assignedTo: tasks.assignedTo }).from(tasks).where(eq(tasks.id, taskId)).for("update");
      if (!current || current.assignedTo !== before.assignedTo) throw new Error("This assignment changed. Refresh and try again.");
      if (f.assignedTo) {
        const [assignee] = await tx.select({ active: users.isActive, bot: users.isBot }).from(users).where(eq(users.id, f.assignedTo));
        if (!assignee?.active || assignee.bot) throw new Error("Choose an active teammate.");
      }
    }
    const [updated] = await tx.update(tasks)
    .set({
      ...(f.title !== undefined ? { title: f.title } : {}),
      ...(f.description !== undefined ? { description: f.description } : {}),
      ...(f.dueDate !== undefined ? { dueDate: f.dueDate || null } : {}),
      ...(f.dueDate !== undefined ? { dueDateIsManual: true } : {}),
      ...(f.assignedTo !== undefined ? { assignedTo: f.assignedTo } : {}),
      ...(assignmentChanged ? { rank: await nextTaskRank(tx, f.assignedTo ?? null), isNextUp: false, ...taskAssignmentFields(user.id, f.assignedTo ?? null, "direct") } : {}),
      ...(f.dueDate ? { assignmentDeferredAt: null } : {}),
      ...(f.priority !== undefined ? { priority: f.priority } : {}),
      ...(f.isMilestone !== undefined ? { isMilestone: f.isMilestone } : {}),
      updatedAt: new Date(),
    })
    .where(and(
      taskEditPredicate(taskId, user),
      // Even an unchanged submitted assignee must not undo a newer assignment.
      before.assignedTo === null ? isNull(tasks.assignedTo) : eq(tasks.assignedTo, before.assignedTo),
    ))
    .returning({
      projectId: tasks.projectId,
      title: tasks.title,
      dueDate: tasks.dueDate,
      assignedTo: tasks.assignedTo,
    });
    if (!updated) throw new Error("This assignment changed or access was denied. Refresh and try again.");
    if (payment?.royaltyId) await tx.update(royaltyPayments)
      .set({ assigneeId: f.assignedTo }).where(eq(royaltyPayments.id, payment.royaltyId));
    if (payment?.licenseId) await tx.update(licenseFeePayments)
      .set({ assigneeId: f.assignedTo }).where(eq(licenseFeePayments.id, payment.licenseId));
    if (assignmentChanged) {
      await touchTaskQueue(tx, before.assignedTo, user.id);
      await touchTaskQueue(tx, f.assignedTo ?? null, user.id);
    }
    return updated;
  });

  const assignmentChanged =
    f.assignedTo !== undefined && f.assignedTo !== before.assignedTo;
  let notificationsChanged = false;
  if (row && f.dueDate !== undefined) {
    const reconciliation = await reconcileTaskDueDateChange({
      taskId,
      previousDueDate: before.dueDate,
      actorId: user.id,
      notifyAssignee: !assignmentChanged,
    });
    notificationsChanged = reconciliation.notificationsChanged;
    if (reconciliation.changed) {
      await logActivity({
        actorId: user.id,
        projectId: row.projectId,
        entityType: "task",
        entityId: taskId,
        action: "due_date",
        summary: row.dueDate
          ? `Rescheduled "${row.title}" to ${formatDate(row.dueDate)}`
          : `Removed the due date from "${row.title}"`,
      });
    }
  }
  if (row && assignmentChanged) {
    if (f.dueDate === undefined || f.dueDate === before.dueDate) {
      notificationsChanged =
        (await clearTaskDueDateNotifications([taskId])) > 0 ||
        notificationsChanged;
    }
    await notifyAssignment(taskId, row.assignedTo, user.id);
  }
  await revalidateForTask(row?.projectId ?? null);
  return {
    notificationsChanged,
    task: row
      ? { title: row.title, dueDate: row.dueDate, projectId: row.projectId }
      : null,
  };
}
