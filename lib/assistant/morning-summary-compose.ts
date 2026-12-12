/**
 * Pure composition for the assistant's morning summary. No database or
 * network, so the wording and the "stay quiet" rule are testable.
 *
 * The summary is a briefing, not an alarm: it batches what needs the person
 * into one message at the start of their work day, links every line to where
 * the work happens, and skips days when nothing changed since the last one.
 */
import type { AssistantMorningSummaryItem } from "./types";

export const MORNING_SUMMARY_LIMITS = { replies: 5, followUps: 3, tasks: 5 } as const;

/** With nothing new, repeat an unchanged list at most every this many days. */
export const MORNING_SUMMARY_REPEAT_DAYS = 2;

export type MorningSummaryReply = {
  id: string;
  threadId: string;
  counterparty: string | null;
  summary: string;
  askedAt: Date;
  handedOffByName: string | null;
};

export type MorningSummaryFollowUp = {
  id: string;
  threadId: string;
  counterparty: string | null;
  summary: string;
};

export type MorningSummaryTask = {
  id: string;
  title: string;
  dueDate: string;
  projectTitle: string | null;
  href: string;
};

export type MorningSummarySource = {
  userName: string;
  todayIso: string;
  /** Hour of day (0-23) in the workspace time zone, for the greeting. */
  localHour: number;
  replies: MorningSummaryReply[];
  followUps: MorningSummaryFollowUp[];
  tasks: MorningSummaryTask[];
};

export type ComposedMorningSummary = {
  text: string;
  greeting: string;
  hint: string;
  items: AssistantMorningSummaryItem[];
  keys: string[];
  counts: { replies: number; followUps: number; tasks: number };
};

function dayNumber(iso: string): number {
  return Math.floor(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return dayNumber(toIso) - dayNumber(fromIso);
}

function agoLabel(days: number): string {
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

export function composeMorningSummary(
  source: MorningSummarySource,
  previousKeys: ReadonlySet<string>
): ComposedMorningSummary | null {
  const replies = source.replies.slice(0, MORNING_SUMMARY_LIMITS.replies);
  const followUps = source.followUps.slice(0, MORNING_SUMMARY_LIMITS.followUps);
  const tasks = source.tasks.slice(0, MORNING_SUMMARY_LIMITS.tasks);
  if (!replies.length && !followUps.length && !tasks.length) return null;

  const items: AssistantMorningSummaryItem[] = [];
  for (const reply of replies) {
    const key = `reply:${reply.id}`;
    const asked = agoLabel(daysBetween(isoDay(reply.askedAt), source.todayIso));
    const handedOff = reply.handedOffByName
      ? `${firstName(reply.handedOffByName)} left this for you`
      : null;
    items.push({
      key,
      kind: "reply",
      title: reply.counterparty
        ? `${reply.counterparty}: ${reply.summary}`
        : reply.summary,
      detail: [`Asked ${asked}`, handedOff].filter(Boolean).join(" · "),
      href: `/correspondence/${reply.threadId}`,
      isNew: !previousKeys.has(key),
    });
  }
  for (const followUp of followUps) {
    const key = `follow_up:${followUp.id}`;
    items.push({
      key,
      kind: "follow_up",
      title: followUp.counterparty
        ? `Follow up with ${followUp.counterparty}`
        : "Follow up on an email",
      detail: followUp.summary,
      href: `/correspondence/${followUp.threadId}`,
      isNew: !previousKeys.has(key),
    });
  }
  for (const task of tasks) {
    const key = `task:${task.id}`;
    const late = daysBetween(task.dueDate, source.todayIso);
    items.push({
      key,
      kind: "task",
      title: task.title,
      detail: [
        late > 0 ? `Overdue since ${task.dueDate}` : "Due today",
        task.projectTitle,
      ]
        .filter(Boolean)
        .join(" · "),
      href: task.href,
      isNew: !previousKeys.has(key),
    });
  }

  const name = firstName(source.userName);
  const hello =
    source.localHour < 12 ? "Good morning" : source.localHour < 17 ? "Good afternoon" : "Hello";
  const greeting = `${hello}${name ? `, ${name}` : ""}. Here is what needs you today.`;
  const examples: string[] = [];
  if (replies.length) {
    const who = replies[0].counterparty;
    examples.push(`"draft the reply to ${who && !who.includes("@") ? firstName(who) : "them"}"`);
  }
  if (replies.length || followUps.length) examples.push(`"snooze that for 3 days"`);
  examples.push(`"mark it done"`);
  const hint = `Reply here if you want help, for example ${examples.join(", ")}. I always show you an email before it is sent.`;

  const section = (title: string, kind: AssistantMorningSummaryItem["kind"]) => {
    const lines = items
      .filter((item) => item.kind === kind)
      .map((item) => `- ${item.title}${item.detail ? ` (${item.detail})` : ""}`);
    return lines.length ? [title, ...lines].join("\n") : null;
  };
  const text = [
    greeting,
    section("Replies you owe", "reply"),
    section("Follow-ups due", "follow_up"),
    section("Tasks", "task"),
    hint,
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    text,
    greeting,
    hint,
    items,
    keys: items.map((item) => item.key),
    counts: {
      replies: source.replies.length,
      followUps: source.followUps.length,
      tasks: source.tasks.length,
    },
  };
}

/**
 * Post when something is new since the last summary, or when an unchanged
 * list has not been repeated for a couple of days. Otherwise stay quiet.
 */
export function shouldPostMorningSummary(input: {
  keys: readonly string[];
  previous: { keys: readonly string[]; localDate: string } | null;
  todayIso: string;
}): boolean {
  if (!input.keys.length) return false;
  if (!input.previous) return true;
  if (input.previous.localDate === input.todayIso) return false;
  const seen = new Set(input.previous.keys);
  if (input.keys.some((key) => !seen.has(key))) return true;
  return daysBetween(input.previous.localDate, input.todayIso) >= MORNING_SUMMARY_REPEAT_DAYS;
}

/** The bell and push line, e.g. "2 replies owed · 1 task due". */
export function morningSummaryNotificationBody(counts: ComposedMorningSummary["counts"]): string {
  const parts: string[] = [];
  if (counts.replies) parts.push(plural(counts.replies, "reply owed", "replies owed"));
  if (counts.followUps) parts.push(plural(counts.followUps, "follow-up due", "follow-ups due"));
  if (counts.tasks) parts.push(plural(counts.tasks, "task due", "tasks due"));
  return parts.join(" · ");
}

// ── timing ───────────────────────────────────────────────────────────────────

export type MorningSummarySchedule = {
  timeZone: string;
  /** Minutes after local midnight when the summary may be posted. */
  startMinutes: number;
  /** Work days, 0 = Sunday … 6 = Saturday, read in `timeZone`. */
  workDays: readonly number[];
  /** How long after the start a late summary is still worth posting. */
  windowMinutes: number;
};

/** "HH:MM" → minutes after midnight, or null when the value is not a time. */
export function parseLocalTime(value: string | null | undefined): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * Each person's summary follows their chosen clock: the workspace time zone by
 * default, or their own Profile time zone when they work somewhere else.
 */
export function morningSummaryScheduleFor(input: {
  preference: "workspace" | "profile";
  profileTimeZone: string | null;
  time: string | null;
  workspace: {
    timezone: string;
    workDays: readonly number[];
    workHoursStart: number;
    workHoursEnd: number;
  };
}): MorningSummarySchedule {
  const timeZone =
    input.preference === "profile" && validTimeZone(input.profileTimeZone)
      ? input.profileTimeZone!
      : input.workspace.timezone || "UTC";
  return {
    timeZone,
    startMinutes: parseLocalTime(input.time) ?? input.workspace.workHoursStart,
    workDays: input.workspace.workDays.length ? input.workspace.workDays : [1, 2, 3, 4, 5],
    windowMinutes: Math.max(240, input.workspace.workHoursEnd - input.workspace.workHoursStart),
  };
}

function validTimeZone(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function localParts(now: Date, timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      hourCycle: "h23",
    });
    formatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  const hour = Number(get("hour")) % 24;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    weekday,
    hour,
    minutes: hour * 60 + Number(get("minute")),
  };
}

/** Whether the person's summary may be posted now, and the local date it is for. */
export function morningSummaryWindow(now: Date, schedule: MorningSummarySchedule) {
  const local = localParts(now, schedule.timeZone);
  const open =
    schedule.workDays.includes(local.weekday) &&
    local.minutes >= schedule.startMinutes &&
    local.minutes < schedule.startMinutes + schedule.windowMinutes;
  return { open, localDate: local.date, localHour: local.hour };
}

/**
 * The next moment a summary window opens after `now` (today's, if it has not
 * opened yet). Searches by the hour, so it is correct across daylight saving
 * changes without a time zone library.
 */
export function nextMorningSummaryStart(now: Date, schedule: MorningSummarySchedule): Date {
  const start = new Date(Math.floor(now.getTime() / 60_000) * 60_000 + 60_000);
  for (let minute = 0; minute <= 8 * 24 * 60; minute += 15) {
    const candidate = new Date(start.getTime() + minute * 60_000);
    const local = localParts(candidate, schedule.timeZone);
    if (
      schedule.workDays.includes(local.weekday) &&
      local.minutes >= schedule.startMinutes &&
      local.minutes < schedule.startMinutes + 15
    ) {
      return candidate;
    }
  }
  return new Date(now.getTime() + 24 * 60 * 60_000);
}
