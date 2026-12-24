import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

import { isUndatedTeammateRequest } from "@/lib/tasks/assignment";
import { selectPersonalWork } from "@/lib/tasks/attention";
import type { MyTaskRow, MyWorkTaskRow } from "@/lib/tasks/queries";

import { daysBetween, type MorningSummarySchedule } from "./morning-summary-compose";
import type { AssistantMorningSummaryItem } from "./types";

const REVIEW_GAP_DAYS = 7;

export function normalizeTeammatePace(value: number | null | undefined): number {
  return value === 1 || value === 2 ? value : 0;
}

const localDay = (date: Date, timeZone: string) => formatInTimeZone(date, timeZone, "yyyy-MM-dd");
const titleGroup = (title: string) => title.trim().replace(/\s+/g, " ").toLowerCase();

type TeammateRequest = {
  key: string;
  task: MyTaskRow;
  assignedAt: Date;
  age: number;
  group: string;
};

function olderTeammateRequests(rows: readonly MyTaskRow[], todayIso: string, timeZone: string) {
  const requests: TeammateRequest[] = [];
  for (const task of rows) {
    if (!isUndatedTeammateRequest(task) || !task.assignedAt ||
        task.assignmentDeferredAt || task.isNextUp || task.blockedByTitle !== null) continue;
    const age = daysBetween(localDay(task.assignedAt, timeZone), todayIso);
    if (age < REVIEW_GAP_DAYS) continue;
    requests.push({
      key: `teammate:${task.id}:${task.assignedAt.toISOString()}`,
      task,
      assignedAt: task.assignedAt,
      age,
      group: titleGroup(task.title),
    });
  }
  return requests;
}

function taskLink(task: MyTaskRow) {
  return {
    taskId: task.id,
    href: `${task.projectSlug ? `/projects/${task.projectSlug}/tasks` : "/tasks"}?task=${task.id}`,
    project: task.projectTitle,
  };
}

function teammateItem(request: TeammateRequest, relatedRequests: readonly TeammateRequest[]) {
  const { task, key, assignedAt, age } = request;
  const assigner = task.assignedByName?.trim().split(/\s+/)[0];
  const related = relatedRequests.map(({ task }) => taskLink(task));
  return {
    key,
    kind: "teammate",
    title: task.title,
    detail: `${assigner ? `${assigner} assigned this` : "Assigned"} ${age} days ago`,
    ...taskLink(task),
    assignedAt: assignedAt.toISOString(),
    related,
    isNew: false,
  } satisfies AssistantMorningSummaryItem;
}

function olderFirst(a: TeammateRequest, b: TeammateRequest) {
  return a.assignedAt.getTime() - b.assignedAt.getTime() || a.task.id.localeCompare(b.task.id);
}

export function rankTeammateSuggestions(
  rows: readonly MyTaskRow[],
  appearances: ReadonlyMap<string, string>,
  todayIso: string,
  timeZone: string,
  limit: number,
): AssistantMorningSummaryItem[] {
  if (!Number.isFinite(limit) || limit < 1) return [];
  const eligible = olderTeammateRequests(rows, todayIso, timeZone).sort(olderFirst);
  const lastSeen = (request: TeammateRequest) => appearances.get(request.key) ?? "";
  const ranked = eligible.filter((request) => {
    const date = lastSeen(request);
    return !date || daysBetween(date, todayIso) >= REVIEW_GAP_DAYS;
  }).sort((a, b) => lastSeen(a).localeCompare(lastSeen(b)) || olderFirst(a, b));

  const selected: TeammateRequest[] = [];
  const groups = new Set<string>();
  while (ranked.length && selected.length < Math.floor(limit)) {
    const unseen = !lastSeen(ranked[0]);
    const distinct = ranked.findIndex((request) => !lastSeen(request) === unseen && !groups.has(request.group));
    const [request] = ranked.splice(Math.max(0, distinct), 1);
    selected.push(request);
    groups.add(request.group);
  }
  return selected.map((request) => teammateItem(request,
    eligible.filter((other) => other.key !== request.key && other.group === request.group)
  ));
}

/** Recheck today's featured assignments and their still-eligible saved links. */
export function refreshTeammateSuggestions(
  rows: readonly MyTaskRow[],
  saved: readonly AssistantMorningSummaryItem[],
  todayIso: string,
  timeZone: string,
): Map<string, AssistantMorningSummaryItem> {
  const savedTaskIds = new Set(saved.flatMap((item) => [item.taskId, ...(item.related ?? []).map((link) => link.taskId)]));
  const eligible = olderTeammateRequests(rows.filter(({ id }) => savedTaskIds.has(id)), todayIso, timeZone);
  const byTaskId = new Map(eligible.map((request) => [request.task.id, request]));
  const updated = new Map<string, AssistantMorningSummaryItem>();
  for (const item of saved) {
    if (!item.taskId) continue;
    const request = byTaskId.get(item.taskId);
    if (!request || request.key !== item.key) continue;
    const related = (item.related ?? []).flatMap(({ taskId }) => {
      const other = byTaskId.get(taskId);
      return other && other.group === request.group ? [other] : [];
    });
    const next = teammateItem(request, related);
    const same = next.title === item.title && next.href === item.href && next.detail === item.detail &&
      next.project === item.project && next.related.length === item.related?.length && next.related.every((link, index) => {
        const before = item.related?.[index];
        return before?.taskId === link.taskId && before.href === link.href && before.project === link.project;
      });
    updated.set(item.key, same ? item : next);
  }
  return updated;
}

export function isWeeklyReviewDay(todayIso: string, workDays: readonly number[]): boolean {
  // A calendar week runs Monday through Sunday here, even if people work weekends.
  const last = [0, 6, 5, 4, 3, 2, 1].find((day) => workDays.includes(day));
  const reviewDay = workDays.includes(5) ? 5 : last;
  return new Date(`${todayIso}T00:00:00Z`).getUTCDay() === reviewDay;
}

export function weeklyReviewStart(todayIso: string, schedule: MorningSummarySchedule): Date {
  const previous = new Date(`${todayIso}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - REVIEW_GAP_DAYS);
  previous.setUTCMinutes(schedule.startMinutes);
  return fromZonedTime(previous.toISOString().slice(0, 16), schedule.timeZone);
}

export function composeWeeklyReview(
  rows: readonly MyWorkTaskRow[],
  todayIso: string,
  timeZone: string,
  from: Date,
  until: Date,
): AssistantMorningSummaryItem[] {
  const completed = rows.filter((task) => task.status === "done" && task.completedAt &&
    task.completedAt >= from && task.completedAt < until);
  const cleared = completed.filter((task) => task.assignedAt && task.completedAt &&
    isUndatedTeammateRequest({ ...task, status: "todo" }) &&
    daysBetween(localDay(task.assignedAt, timeZone), localDay(task.completedAt, timeZone)) >= REVIEW_GAP_DAYS);
  const { later, waiting } = selectPersonalWork([...rows], todayIso, timeZone);
  const alreadyCounted = new Set([...later, ...waiting].map((task) => task.id));
  const blocked = rows.filter((task) => task.status !== "done" && task.blockedByTitle !== null && !alreadyCounted.has(task.id));
  const waitingCount = waiting.length + blocked.length;
  if (!completed.length && !waitingCount && !later.length) return [];
  const examples = [
    { label: "Finished", task: cleared[0] ?? completed[0] },
    { label: "Waiting", task: blocked[0] ?? waiting[0] },
    { label: "In Later", task: later.find(t => t.assignmentDeferredAt) ?? later[0] },
  ].flatMap(({ label, task }) => task ? [{
    label, title: task.title, href: taskLink(task).href,
    context: label === "Waiting" ? task.blockedByTitle ?? "Printer confirmation" : task.projectTitle,
  }] : []);
  return [{
    examples,
    key: `weekly:${todayIso}`,
    kind: "weekly",
    title: `${completed.length} completed · ${waitingCount} waiting · ${later.length} in Later`,
    detail: `${cleared.length} older teammate ${cleared.length === 1 ? "request" : "requests"} cleared`,
    href: "/tasks",
    isNew: false,
  }];
}
