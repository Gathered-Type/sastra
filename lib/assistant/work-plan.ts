import { selectPersonalWork } from "@/lib/tasks/attention";
import type { MyTaskRow } from "@/lib/tasks/queries";

export function workItem(task: MyTaskRow) {
  return {
    taskId: task.id,
    title: task.title,
    project: task.projectTitle,
    slug: task.projectSlug,
    link: task.projectSlug ? `/projects/${task.projectSlug}/tasks?task=${task.id}` : `/tasks?task=${task.id}`,
    status: task.status,
    priority: task.priority,
    due: task.dueDate,
    estimatedMinutes: Number(task.estimateHours) > 0 ? Math.ceil(Number(task.estimateHours) * 60) : null,
    nextUp: task.isNextUp,
    blockedBy: task.blockedByTitle,
    assignedBy: task.assignedByName,
    assignedAt: task.assignedAt?.toISOString(),
    deferred: !!task.assignmentDeferredAt,
  };
}

/** Preserve the manager's order and surface deadline conflicts even on a short day. */
export function planWork(
  tasks: MyTaskRow[], today: string, timeZone: string,
  options: { minutes?: number; count?: number; skip?: string[] } = {},
) {
  const work = selectPersonalWork(tasks, today, timeZone);
  const overdue = work.attention.filter(t => t.dueDate && t.dueDate < today)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const queue = [
    ...work.nextUp.map(task => ({ task, reason: "Shared Next up" })),
    ...work.remainingDueToday.map(task => ({ task, reason: "Due today" })),
    ...overdue.map(task => ({ task, reason: "Overdue" })),
    ...work.followUpDue.map(task => ({ task, reason: "Printer follow-up due" })),
    ...work.working.map(task => ({ task, reason: "Already started" })),
    ...work.fromTeammates.slice().sort((a,b) =>
      (a.assignedAt?.getTime() ?? Infinity) - (b.assignedAt?.getTime() ?? Infinity)
    ).map(task => ({ task, reason: "Older teammate request" })),
    ...work.attention.map(task => ({ task, reason: "Other assigned work" })),
  ];
  const seen = new Set(options.skip);
  const available = queue.filter(({task}) => {
    if (task.blockedByTitle || seen.has(task.id)) return false;
    seen.add(task.id);
    return true;
  }).map(({task, reason}) => ({ ...workItem(task), reason }));
  let left = options.minutes ?? Infinity;
  const suggested = [];
  for (const item of available) {
    if (options.minutes !== undefined) {
      if (!item.estimatedMinutes || item.estimatedMinutes > left) continue;
      left -= item.estimatedMinutes;
    }
    suggested.push(item);
    if (suggested.length >= (options.count ?? 1)) break;
  }
  const due = tasks.filter(t => t.status !== "done" && t.dueDate && t.dueDate <= today);
  return {
    today, suggested,
    ...(options.minutes !== undefined && !suggested.length
      ? { noKnownFit: true, unestimated: available.filter(item => !item.estimatedMinutes).slice(0, 2) } : {}),
    firstReadyNextUp: work.nextUp.length ? workItem(work.nextUp[0]) : null,
    dueCount: due.length,
    deadlines: due.sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)).slice(0, 5).map(workItem),
    blockedNextUp: work.blockedNextUp.slice(0, 3).map(workItem),
  };
}
