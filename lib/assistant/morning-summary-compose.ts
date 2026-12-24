/**
 * Pure composition for the assistant's morning summary. No database or
 * network, so the wording and the "stay quiet" rule are testable.
 *
 * The summary is a briefing, not an alarm: it batches what needs the person
 * into one message at the start of their work day, links every line to where
 * the work happens, and stays quiet when there is nothing new. What a person
 * has already been told is folded away, then brought back less and less often.
 */
import { formatDate } from "@/lib/format";

import type { AssistantMorningSummaryItem } from "./types";

export const MORNING_SUMMARY_LIMITS = { replies: 5, followUps: 3, chat: 5, tasks: 5 } as const;

/** The bell alert for a summary. Reading the summary in the conversation clears it. */
export const MORNING_SUMMARY_NOTIFICATION_TYPE = "assistant_morning_summary";

/**
 * With nothing new, remind people of what is still open after this many work
 * days, and wait longer each time: three days, a week, then two weeks. A list
 * that keeps coming back unchanged teaches people to stop reading it.
 */
export const MORNING_SUMMARY_REMINDER_GAPS = [3, 5, 10] as const;

/** Beside new items, one already listed is shown in full this often. */
const SHOW_AGAIN_DAYS = 7;

export type MorningSummaryReply = {
  id: string;
  threadId: string;
  counterparty: string | null;
  summary: string;
  askedAt: Date;
  /** When a snooze ended, if the person snoozed it. */
  snoozedUntil: Date | null;
  handedOffByName: string | null;
};

export type MorningSummaryFollowUp = {
  id: string;
  threadId: string;
  counterparty: string | null;
  summary: string;
  /** When it came due, or when the last snooze ended. */
  dueAt: Date;
};

export type MorningSummaryChat = {
  id: string;
  channelId: string;
  kind: "reply" | "todo";
  title: string;
  dueDate: string | null;
  /** "Direct message" or the channel's name. */
  conversation: string;
  /** Who wrote it. Null when the person said it themselves. */
  from: string | null;
  saidAt: Date;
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
  /** Work days, 0 = Sunday … 6 = Saturday. */
  workDays: readonly number[];
  replies: MorningSummaryReply[];
  followUps: MorningSummaryFollowUp[];
  chat: MorningSummaryChat[];
  tasks: MorningSummaryTask[];
};

export type ComposedMorningSummary = {
  text: string;
  greeting: string;
  hint: string;
  items: AssistantMorningSummaryItem[];
  keys: string[];
  /** The bell and push line, or null for an optional review without an alert. */
  notification: string | null;
};

/** An earlier summary, as far as deciding what to repeat needs it. */
export type PastMorningSummary = {
  localDate: string;
  postedAt: Date;
  items: readonly Pick<AssistantMorningSummaryItem, "key" | "isNew" | "earlier">[];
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

function dueLabel(dueDate: string, todayIso: string): string {
  const late = daysBetween(dueDate, todayIso);
  if (late > 0) return `Overdue since ${formatDate(dueDate)}`;
  return late === 0 ? "Due today" : `Due ${formatDate(dueDate)}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

type Listed = { postedAt: Date; date: string; fullDate: string };

/** When each item was last listed, and last shown in full. `past` is newest first. */
function listedBefore(past: readonly PastMorningSummary[]): Map<string, Listed> {
  const listed = new Map<string, Listed>();
  for (const summary of past) {
    for (const { key, earlier } of summary.items) {
      const known = listed.get(key);
      if (!known) {
        listed.set(key, {
          postedAt: summary.postedAt,
          date: summary.localDate,
          fullDate: earlier ? "" : summary.localDate,
        });
      } else if (!known.fullDate && !earlier) {
        known.fullDate = summary.localDate;
      }
    }
  }
  return listed;
}

function workDaysBetween(fromIso: string, toIso: string, workDays: readonly number[]): number {
  let count = 0;
  // 1970-01-01 was a Thursday.
  for (let day = dayNumber(fromIso) + 1; day <= dayNumber(toIso); day += 1) {
    if (workDays.includes((day + 4) % 7)) count += 1;
  }
  return count;
}

/** With nothing new: whether it is time to remind the person of what is open. */
function reminderDue(past: readonly PastMorningSummary[], source: MorningSummarySource): boolean {
  const lastNews = past.findIndex((summary) => summary.items.some((item) => item.isNew));
  const reminders = lastNews === -1 ? past.length : lastNews;
  const gap = MORNING_SUMMARY_REMINDER_GAPS[Math.min(reminders, MORNING_SUMMARY_REMINDER_GAPS.length - 1)];
  return workDaysBetween(past[0].localDate, source.todayIso, source.workDays) >= gap;
}

type Candidate = {
  item: Omit<AssistantMorningSummaryItem, "isNew" | "earlier">;
  /** When it last started to need the person: a moment, or a local date. */
  raised: Date | string | null;
};

function candidates(source: MorningSummarySource): Candidate[] {
  return [
    ...source.replies.map((reply): Candidate => {
      const waited = daysBetween(isoDay(reply.askedAt), source.todayIso);
      return {
        item: {
          key: `reply:${reply.id}`,
          kind: "reply",
          title: reply.counterparty ? `${reply.counterparty}: ${reply.summary}` : reply.summary,
          detail: [
            `Asked ${agoLabel(waited)}`,
            reply.handedOffByName ? `${firstName(reply.handedOffByName)} left this for you` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          href: `/correspondence/${reply.threadId}`,
        },
        raised:
          reply.snoozedUntil && reply.snoozedUntil > reply.askedAt ? reply.snoozedUntil : reply.askedAt,
      };
    }),
    ...source.followUps.map(
      (followUp): Candidate => ({
        item: {
          key: `follow_up:${followUp.id}`,
          kind: "follow_up",
          title: followUp.counterparty ? `Follow up with ${followUp.counterparty}` : "Follow up on an email",
          detail: followUp.summary,
          href: `/correspondence/${followUp.threadId}`,
        },
        raised: followUp.dueAt,
      })
    ),
    ...source.chat.map((said): Candidate => {
      const who = !said.from
        ? "You said you would"
        : `${firstName(said.from)} ${said.kind === "reply" ? "is waiting for an answer" : "asked"}`;
      return {
        item: {
          key: `chat:${said.id}`,
          kind: "chat",
          title: said.title,
          detail: [
            who,
            said.conversation,
            agoLabel(daysBetween(isoDay(said.saidAt), source.todayIso)),
            said.dueDate ? dueLabel(said.dueDate, source.todayIso) : null,
          ]
            .filter(Boolean)
            .join(" · "),
          href: `/chat/${said.channelId}`,
          canAddTask: said.kind === "todo",
        },
        // Listed early, it is news again on the day it is due.
        raised: said.dueDate && said.dueDate <= source.todayIso ? said.dueDate : null,
      };
    }),
    ...source.tasks.map(
      (task): Candidate => ({
        item: {
          key: `task:${task.id}`,
          kind: "task",
          title: task.title,
          detail: [dueLabel(task.dueDate, source.todayIso), task.projectTitle].filter(Boolean).join(" · "),
          href: task.href,
        },
        raised: task.dueDate,
      })
    ),
  ];
}

const KINDS = [
  { kind: "reply", limit: MORNING_SUMMARY_LIMITS.replies, one: "reply owed", many: "replies owed" },
  { kind: "follow_up", limit: MORNING_SUMMARY_LIMITS.followUps, one: "follow-up due", many: "follow-ups due" },
  { kind: "chat", limit: MORNING_SUMMARY_LIMITS.chat, one: "thing from chat", many: "things from chat" },
  { kind: "task", limit: MORNING_SUMMARY_LIMITS.tasks, one: "task due", many: "tasks due" },
] as const;

/**
 * Today's summary, or null to stay quiet. `past` is newest first.
 *
 * Something new always gets a summary. It shows the new items in full and
 * folds away what the person was already told, except items not shown in full
 * for a week. With nothing new, they get a reminder after a growing gap.
 */
export function composeMorningSummary(
  source: MorningSummarySource,
  past: readonly PastMorningSummary[],
  review: readonly AssistantMorningSummaryItem[] = [],
): ComposedMorningSummary | null {
  if (past[0]?.localDate === source.todayIso) return null;
  const ordinaryPast = past.map((summary) => ({
    ...summary,
    items: summary.items.filter(({ key }) => KINDS.some(({ kind }) => key.startsWith(`${kind}:`))),
  })).filter(({ items }) => items.length > 0);
  const ordinary = composeOrdinarySummary(source, ordinaryPast);
  if (!review.length) return ordinary;

  const greeting = ordinary?.greeting ?? greetingFor(source);
  const hint = ordinary?.hint ?? "Reply here if you want help reviewing your work.";
  const items = [...(ordinary?.items ?? []), ...review];
  return {
    text: summaryText(greeting, items, hint),
    greeting,
    hint,
    items,
    keys: items.map((item) => item.key),
    notification: ordinary?.notification ?? null,
  };
}

function greetingFor(source: MorningSummarySource) {
  const name = firstName(source.userName);
  const hello = source.localHour < 12 ? "Good morning" : source.localHour < 17 ? "Good afternoon" : "Hello";
  return `${hello}${name ? `, ${name}` : ""}.`;
}

function composeOrdinarySummary(source: MorningSummarySource, past: readonly PastMorningSummary[]): ComposedMorningSummary | null {
  const listed = listedBefore(past);
  const open = candidates(source).map(({ item, raised }) => {
    const before = listed.get(item.key);
    const isNew =
      !before ||
      (raised instanceof Date ? raised > before.postedAt : raised !== null && raised > before.date);
    return { item, isNew, fullDate: before?.fullDate ?? "" };
  });
  if (!open.length) return null;
  const reminder = !open.some((entry) => entry.isNew);
  if (reminder && !reminderDue(past, source)) return null;

  const items: AssistantMorningSummaryItem[] = KINDS.flatMap(({ kind, limit }) => {
    let room: number = limit;
    return (
      open
        .filter((entry) => entry.item.kind === kind)
        // New first, then what was shown in full the longest ago.
        .sort((a, b) => Number(b.isNew) - Number(a.isNew) || (a.fullDate < b.fullDate ? -1 : Number(a.fullDate > b.fullDate)))
        .flatMap(({ item, isNew, fullDate }) => {
          const full =
            room > 0 &&
            (isNew || reminder || !fullDate || daysBetween(fullDate, source.todayIso) >= SHOW_AGAIN_DAYS);
          if (full) room -= 1;
          // More new items than fit wait for tomorrow, still marked new.
          else if (isNew) return [];
          return [{ ...item, isNew, ...(full ? {} : { earlier: true }) }];
        })
    );
  });

  const greeting = `${greetingFor(source)} ${
    reminder ? "Nothing new today, but this is still open." : "Here is what needs you today."
  }`;

  const shown = items.filter((item) => !item.earlier);
  const email = shown.some((item) => item.kind === "reply" || item.kind === "follow_up");
  const examples: string[] = [];
  if (shown.some((item) => item.kind === "reply")) {
    const first = shown.find((item) => item.kind === "reply")?.key;
    const who = source.replies.find((reply) => `reply:${reply.id}` === first)?.counterparty;
    examples.push(`"draft the reply to ${who && !who.includes("@") ? firstName(who) : "them"}"`);
  }
  if (email) examples.push(`"snooze that for 3 days"`);
  if (shown.some((item) => item.canAddTask)) examples.push(`"add a task for that"`);
  if (reminder && shown.some((item) => item.kind === "task")) examples.push(`"move it to Monday"`);
  examples.push(`"mark it done"`);
  const hint = [
    reminder
      ? `If something is finished or can wait, tell me here, for example ${examples.join(", ")}.`
      : `Reply here if you want help, for example ${examples.join(", ")}.`,
    email ? "I always show you an email before it is sent." : null,
  ]
    .filter(Boolean)
    .join(" ");

  const tally = (entries: typeof open) =>
    KINDS.flatMap(({ kind, one, many }) => {
      const count = entries.filter((entry) => entry.item.kind === kind).length;
      return count ? [plural(count, one, many)] : [];
    });
  const told = open.filter((entry) => !entry.isNew);
  const notification = reminder
    ? `Still open: ${tally(open).join(" · ")}`
    : [...tally(open.filter((entry) => entry.isNew)), ...(told.length ? [`${told.length} still open`] : [])].join(" · ");

  return {
    text: summaryText(greeting, items, hint),
    greeting,
    hint,
    items,
    keys: items.map((item) => item.key),
    notification,
  };
}

/** The assistant rereads this text with every answer, so a long list is cut. */
const TEXT_LINES = 10;

function summaryText(greeting: string, items: readonly AssistantMorningSummaryItem[], hint: string) {
  const section = (title: string, lines: readonly AssistantMorningSummaryItem[]) =>
    lines.length
      ? [
          title,
          ...lines
            .slice(0, TEXT_LINES)
            .flatMap((item) => {
              const detail = [item.detail, item.project, item.related?.length ? `${item.related.length} similar requests` : null]
                .filter(Boolean).join(" · ");
              return [
                `- ${item.title}${detail ? ` (${detail})` : ""}`,
                ...(item.examples ?? []).map(e => `  ${e.label} · ${e.title}${e.context ? ` · ${e.context}` : ""}`),
              ];
            }),
          ...(lines.length > TEXT_LINES ? [`- and ${lines.length - TEXT_LINES} more`] : []),
        ].join("\n")
      : null;
  const full = (kind: AssistantMorningSummaryItem["kind"]) =>
    items.filter((item) => item.kind === kind && !item.earlier);
  return [
    greeting,
    section("Replies you owe", full("reply")),
    section("Follow-ups due", full("follow_up")),
    section("From chat", full("chat")),
    section("Tasks", full("task")),
    section("Still open", items.filter((item) => item.earlier)),
    section("From teammates · No due date", full("teammate")),
    section("Weekly review", full("weekly")),
    hint,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function remainingMorningSummary(
  original: { content: string; items: AssistantMorningSummaryItem[] },
  openKeys: ReadonlySet<string>,
  refreshedItems?: ReadonlyMap<string, AssistantMorningSummaryItem>,
) {
  const items = original.items.filter((item) => openKeys.has(item.key))
    .map((item) => refreshedItems?.get(item.key) ?? item);
  if (!items.length) return { items, content: "Nothing left on this list." };
  if (items.length === original.items.length && items.every((item, index) => item === original.items[index])) return original;

  // The saved hint can name a reply that has since been answered.
  const hint = items.some((item) => item.kind === "reply" || item.kind === "follow_up")
    ? "Reply here to ask for a draft or snooze an item. You’ll review any email before sending."
    : "Reply here if you want help with any of these.";
  const greeting = items.length === original.items.length
    ? "Morning summary"
    : `Morning summary · ${items.length} of ${original.items.length} left`;
  return { items, content: summaryText(greeting, items, hint) };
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
  // Everything in the summary is as of this moment, so a late or repeated look
  // never turns the afternoon's news into a second "morning" message.
  const opensAt = new Date(
    Math.floor(now.getTime() / 60_000) * 60_000 - (local.minutes - schedule.startMinutes) * 60_000
  );
  return { open, opensAt, localDate: local.date, localHour: local.hour };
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
