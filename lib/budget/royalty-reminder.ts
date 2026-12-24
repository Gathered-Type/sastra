import "server-only";

import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { projects, tasks } from "@/lib/db/schema";
import { formatDate } from "@/lib/format";
import { notify } from "@/lib/notifications";
import { getOrCreateBudgetSettings } from "./queries";

function nextAnnualDueDate(month: number, day: number, from = new Date()): string {
  const today = from.toISOString().slice(0, 10);
  const clampedForYear = (year: number) => {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const safeDay = Math.min(day, lastDay);
    return `${year}-${String(month).padStart(2, "0")}-${String(safeDay).padStart(
      2,
      "0"
    )}`;
  };
  const candidate = clampedForYear(from.getFullYear());
  return candidate >= today ? candidate : clampedForYear(from.getFullYear() + 1);
}

export async function ensureRoyaltyReminderTask(
  projectId: string,
  actorId?: string | null
): Promise<boolean> {
  const [project] = await db
    .select({
      id: projects.id,
      title: projects.title,
      slug: projects.slug,
      requiresRoyalties: projects.requiresRoyalties,
      royaltyPercentage: projects.royaltyPercentage,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project?.requiresRoyalties) return false;

  const settings = await getOrCreateBudgetSettings(projectId);
  // When an amount is set, the recurring-payment path owns generation instead.
  if (settings.royaltyAmount != null && Number(settings.royaltyAmount) > 0) {
    return false;
  }
  if (
    !settings.royaltyDueMonth ||
    !settings.royaltyDueDay ||
    !settings.royaltyTaskAssigneeId
  ) {
    return false;
  }

  const dueDate = nextAnnualDueDate(
    settings.royaltyDueMonth,
    settings.royaltyDueDay
  );
  const title = `Send annual royalty information for ${project.title}`;
  const [existing] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.projectId, projectId),
        eq(tasks.title, title),
        eq(tasks.dueDate, dueDate),
        ne(tasks.status, "done")
      )
    )
    .limit(1);
  if (existing) return false;

  const description = [
    `Send annual royalty information for ${project.title}.`,
    settings.royaltyRecipientEmail
      ? `Recipient: ${settings.royaltyRecipientEmail}.`
      : null,
    project.royaltyPercentage ? `Royalty rate: ${project.royaltyPercentage}%.` : null,
    `Annual due date: ${String(settings.royaltyDueMonth).padStart(2, "0")}-${String(
      settings.royaltyDueDay
    ).padStart(2, "0")}.`,
  ]
    .filter(Boolean)
    .join("\n");

  const [task] = await db
    .insert(tasks)
    .values({
      projectId,
      title,
      description,
      status: "todo",
      priority: "medium",
      assignedTo: settings.royaltyTaskAssigneeId,
      createdBy: actorId ?? null,
      dueDate,
      isMilestone: true,
    })
    .returning({ id: tasks.id });

  if (settings.royaltyTaskAssigneeId !== actorId) {
    await notify({
      userId: settings.royaltyTaskAssigneeId,
      type: "task_assigned",
      title: `Task assigned to you: ${title}`,
      body: `Due ${formatDate(dueDate)}`,
      project: project.title,
      link: `/projects/${project.slug}/tasks`,
      data: { taskId: task.id, projectId },
    });
  }
  return true;
}
