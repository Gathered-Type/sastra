import "server-only";

import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";

import { listChatFollowThrough, readChatFor } from "@/lib/chat/follow-through";
import { db } from "@/lib/db";
import {
  assistantMorningSummaries,
  assistantMessages,
  assistantSettings,
  emailFollowUps,
  emailReplyItems,
  projects,
  tasks,
  user,
} from "@/lib/db/schema";
import { counterpartyNames } from "@/lib/email/reply-tracking";
import { canOwnReplyItems } from "@/lib/email/reply-tracking-policy";
import { notify } from "@/lib/notifications";
import { getMyTasks, getMyWorkTasks } from "@/lib/tasks/queries";
import { getWorkspaceSettings, type WorkspaceSettings } from "@/lib/workspace/queries";
import {
  composeMorningSummary,
  MORNING_SUMMARY_NOTIFICATION_TYPE as TYPE,
  morningSummaryScheduleFor,
  morningSummaryWindow,
  nextMorningSummaryStart,
  parseLocalTime,
  remainingMorningSummary,
  type MorningSummarySchedule,
  type MorningSummarySource,
} from "./morning-summary-compose";
import {
  composeWeeklyReview,
  isWeeklyReviewDay,
  normalizeTeammatePace,
  rankTeammateSuggestions,
  refreshTeammateSuggestions,
  weeklyReviewStart,
} from "./morning-summary-review";
import type { AssistantMorningSummaryItem } from "./types";

/** Enough that old work never hides something new. The card shows far fewer. */
const LOAD_LIMIT = 100;
/** Earlier summaries that decide what is new and what was already told. */
const HISTORY_SUMMARIES = 90;
/** Chat is read early in someone's morning. Later news waits for tomorrow. */
const READ_CHAT_FOR_MS = 2 * 60 * 60_000;

class AlreadyPosted extends Error {}

function openReply(userId: string, now: Date) {
  return and(
    eq(emailReplyItems.ownerUserId, userId),
    eq(emailReplyItems.status, "open"),
    eq(emailReplyItems.canWait, false),
    or(isNull(emailReplyItems.snoozedUntil), lte(emailReplyItems.snoozedUntil, now))
  );
}

function dueFollowUp(userId: string, now: Date) {
  return and(
    eq(emailFollowUps.ownerUserId, userId),
    isNull(emailFollowUps.resolvedAt),
    // Timestamps are stored as UTC without a zone, as in the review queue.
    sql`coalesce(${emailFollowUps.snoozedUntil}, ${emailFollowUps.dueAt})
      <= (${now.toISOString()}::timestamptz at time zone 'UTC')`
  );
}

function dueTask(userId: string, localDate: string) {
  return and(eq(tasks.assignedTo, userId), ne(tasks.status, "done"), lte(tasks.dueDate, localDate));
}

// Only revisit the posted IDs. Running the capped morning search again would
// fill completed slots with other work and could hide still-open items.
export async function loadLatestMorningSummary(userId: string) {
  const [summary] = await db
    .select({
      messageId: assistantMorningSummaries.messageId,
      localDate: assistantMorningSummaries.localDate,
      items: assistantMorningSummaries.items,
      content: assistantMessages.content,
      role: user.role,
      profileTimeZone: user.timezone,
      preference: assistantSettings.morningSummaryTimeZone,
    })
    .from(assistantMorningSummaries)
    .innerJoin(assistantMessages, eq(assistantMessages.id, assistantMorningSummaries.messageId))
    .innerJoin(user, eq(user.id, assistantMorningSummaries.userId))
    .leftJoin(assistantSettings, eq(assistantSettings.userId, user.id))
    .where(and(eq(assistantMorningSummaries.userId, userId), eq(assistantMessages.userId, userId)))
    .orderBy(desc(assistantMorningSummaries.createdAt))
    .limit(1);
  if (!summary?.content) return null;

  const ids = (kind: (typeof summary.items)[number]["kind"]) =>
    summary.items.filter((item) => item.kind === kind).map((item) => item.key.slice(kind.length + 1));
  const manager = canOwnReplyItems(summary.role);
  const replies = manager ? ids("reply") : [];
  const followUps = manager ? ids("follow_up") : [];
  const assigned = ids("task");
  const featured = summary.items.filter((item) => item.kind === "teammate");
  const now = new Date();
  const [open, due, fromChat, unfinished, teammateRows, workspace] = await Promise.all([
    replies.length
      ? db.select({ id: emailReplyItems.id }).from(emailReplyItems)
          .where(and(inArray(emailReplyItems.id, replies), openReply(userId, now)))
      : [],
    followUps.length
      ? db.select({ id: emailFollowUps.id }).from(emailFollowUps)
          .where(and(inArray(emailFollowUps.id, followUps), dueFollowUp(userId, now)))
      : [],
    listChatFollowThrough(userId, { ids: ids("chat") }),
    assigned.length
      ? db.select({ id: tasks.id }).from(tasks)
          .where(and(inArray(tasks.id, assigned), dueTask(userId, summary.localDate)))
      : [],
    featured.length ? getMyTasks(userId) : [],
    featured.length ? getWorkspaceSettings() : null,
  ]);
  const refreshed = workspace ? refreshTeammateSuggestions(teammateRows, featured, summary.localDate,
    morningSummaryScheduleFor({
      preference: summary.preference === "profile" ? "profile" : "workspace",
      profileTimeZone: summary.profileTimeZone,
      time: null,
      workspace,
    }).timeZone
  ) : undefined;
  const openKeys = new Set([
    ...open.map(({ id }) => `reply:${id}`),
    ...due.map(({ id }) => `follow_up:${id}`),
    ...fromChat.map(({ id }) => `chat:${id}`),
    ...unfinished.map(({ id }) => `task:${id}`),
    ...(refreshed?.keys() ?? []),
    // The weekly review records what was true at the morning cutoff.
    ...summary.items.filter((item) => item.kind === "weekly").map(({ key }) => key),
  ]);
  return {
    messageId: summary.messageId,
    ...remainingMorningSummary({ items: summary.items, content: summary.content }, openKeys, refreshed),
  };
}

async function teammateAppearances(userId: string): Promise<Map<string, string>> {
  const key = sql<string>`appearance.key`;
  const rows = await db.select({ key, localDate: sql<string>`max(${assistantMorningSummaries.localDate})` })
    .from(assistantMorningSummaries)
    // Only featured rows have an item key. Related links do not use a turn.
    .crossJoin(sql`lateral unnest(${assistantMorningSummaries.itemKeys}) as appearance(key)`)
    .where(and(eq(assistantMorningSummaries.userId, userId), sql`${key} like 'teammate:%'`))
    .groupBy(key);
  return new Map(rows.map((row) => [row.key, row.localDate]));
}

/** The same rotation as the morning card, without consuming an appearance. */
export async function getTeammateSuggestions(
  userId: string,
  todayIso: string,
  timeZone: string,
  limit: number,
): Promise<AssistantMorningSummaryItem[]> {
  if (!Number.isFinite(limit) || limit < 1) return [];
  const [rows, appearances] = await Promise.all([getMyTasks(userId), teammateAppearances(userId)]);
  return rankTeammateSuggestions(rows, appearances, todayIso, timeZone, limit);
}

async function loadSource(
  person: { id: string; name: string; role: string },
  schedule: MorningSummarySchedule,
  window: ReturnType<typeof morningSummaryWindow>
): Promise<MorningSummarySource> {
  const { localDate: todayIso, localHour, opensAt } = window;
  const manager = canOwnReplyItems(person.role);
  const [replyRows, followUpRows, chat, taskRows] = await Promise.all([
    manager
      ? db
          .select({
            id: emailReplyItems.id,
            threadId: emailReplyItems.threadId,
            counterpartyEmail: emailReplyItems.counterpartyEmail,
            summary: emailReplyItems.summary,
            askedAt: emailReplyItems.lastAskedAt,
            snoozedUntil: emailReplyItems.snoozedUntil,
            handedOffByUserId: emailReplyItems.handedOffByUserId,
            handedOffByName: sql<string | null>`(select ${user.name} from ${user} where ${user.id} = ${emailReplyItems.handedOffByUserId})`,
          })
          .from(emailReplyItems)
          .where(and(openReply(person.id, opensAt), lte(emailReplyItems.lastAskedAt, opensAt)))
          // Oldest first: forgotten asks matter more than the newest ones.
          .orderBy(asc(emailReplyItems.lastAskedAt))
          .limit(LOAD_LIMIT)
      : Promise.resolve([]),
    manager
      ? db
          .select({
            id: emailFollowUps.id,
            threadId: emailFollowUps.threadId,
            counterparty: emailFollowUps.counterparty,
            summary: emailFollowUps.summary,
            firstDueAt: emailFollowUps.dueAt,
            snoozedUntil: emailFollowUps.snoozedUntil,
          })
          .from(emailFollowUps)
          .where(dueFollowUp(person.id, opensAt))
          .orderBy(asc(emailFollowUps.dueAt))
          .limit(LOAD_LIMIT)
      : Promise.resolve([]),
    listChatFollowThrough(person.id, { limit: LOAD_LIMIT }),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        dueDate: tasks.dueDate,
        projectTitle: projects.title,
        projectSlug: projects.slug,
      })
      .from(tasks)
      .leftJoin(projects, eq(projects.id, tasks.projectId))
      .where(and(dueTask(person.id, todayIso), lte(tasks.createdAt, opensAt)))
      .orderBy(asc(tasks.dueDate))
      .limit(LOAD_LIMIT),
  ]);
  const names = await counterpartyNames(replyRows.map((row) => row.counterpartyEmail));
  return {
    userName: person.name,
    todayIso,
    localHour,
    workDays: schedule.workDays,
    replies: replyRows.map((row) => ({
      id: row.id,
      threadId: row.threadId,
      counterparty: row.counterpartyEmail
        ? (names.get(row.counterpartyEmail) ?? row.counterpartyEmail)
        : null,
      summary: row.summary,
      askedAt: row.askedAt,
      snoozedUntil: row.snoozedUntil,
      handedOffByName:
        row.handedOffByUserId && row.handedOffByUserId !== person.id
          ? row.handedOffByName
          : null,
    })),
    followUps: followUpRows.map(({ firstDueAt, snoozedUntil, ...row }) => ({
      ...row,
      dueAt: snoozedUntil ?? firstDueAt,
    })),
    chat: chat.filter((item) => item.saidAt <= opensAt),
    tasks: taskRows
      .filter((row): row is typeof row & { dueDate: string } => !!row.dueDate)
      .map((row) => ({
        id: row.id,
        title: row.title,
        dueDate: row.dueDate,
        projectTitle: row.projectTitle,
        href: row.projectSlug
          ? `/projects/${row.projectSlug}/tasks?task=${row.id}`
          : `/tasks?task=${row.id}`,
      })),
  };
}

type Candidate = {
  id: string;
  name: string;
  role: string;
  schedule: MorningSummarySchedule;
  teammatePace: number;
  weeklyReview: boolean;
};

/** Everyone who should get a morning summary, each with their own clock. */
async function loadCandidates(workspace: WorkspaceSettings): Promise<Candidate[]> {
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      role: user.role,
      profileTimeZone: user.timezone,
      preference: assistantSettings.morningSummaryTimeZone,
      time: assistantSettings.morningSummaryTime,
      teammatePace: assistantSettings.teammatePace,
      weeklyReview: assistantSettings.weeklyReview,
    })
    .from(user)
    .leftJoin(assistantSettings, eq(assistantSettings.userId, user.id))
    .where(
      and(
        eq(user.isActive, true),
        eq(user.isBot, false),
        sql`coalesce(${assistantSettings.enabled}, true)`,
        sql`coalesce(${assistantSettings.morningSummariesEnabled}, true)`
      )
    );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    role: String(row.role),
    teammatePace: normalizeTeammatePace(row.teammatePace),
    weeklyReview: row.weeklyReview ?? false,
    schedule: morningSummaryScheduleFor({
      preference: row.preference === "profile" ? "profile" : "workspace",
      profileTimeZone: row.profileTimeZone,
      time: row.time,
      workspace,
    }),
  }));
}

async function latestSummaryDates(userIds: string[]) {
  if (!userIds.length) return new Map<string, string>();
  const rows = await db
    .select({
      userId: assistantMorningSummaries.userId,
      localDate: sql<string>`max(${assistantMorningSummaries.localDate})`,
    })
    .from(assistantMorningSummaries)
    .where(inArray(assistantMorningSummaries.userId, userIds))
    .groupBy(assistantMorningSummaries.userId);
  return new Map(rows.map((row) => [row.userId, row.localDate]));
}

async function loadReview(person: Candidate, window: ReturnType<typeof morningSummaryWindow>) {
  const { teammatePace, schedule } = person;
  const { localDate, opensAt } = window;
  if (!person.weeklyReview || !isWeeklyReviewDay(localDate, schedule.workDays)) {
    return getTeammateSuggestions(person.id, localDate, schedule.timeZone, teammatePace);
  }

  const from = weeklyReviewStart(localDate, schedule);
  const [rows, appearances] = await Promise.all([
    getMyWorkTasks(person.id, from),
    teammatePace ? teammateAppearances(person.id) : new Map<string, string>(),
  ]);
  return [
    ...rankTeammateSuggestions(rows, appearances, localDate, schedule.timeZone, teammatePace),
    ...composeWeeklyReview(rows, localDate, schedule.timeZone, from, opensAt),
  ];
}

/**
 * When the scheduler should next look: soon while someone's window is open
 * and their summary is not posted yet, otherwise when the next window opens.
 */
export async function nextMorningSummaryDue(
  now: Date,
  lastRunAt: Date | null,
  workspace: WorkspaceSettings
): Promise<Date | null> {
  const candidates = await loadCandidates(workspace);
  const latest = await latestSummaryDates(candidates.map((person) => person.id));
  let next: Date | null = null;
  for (const person of candidates) {
    const window = morningSummaryWindow(now, person.schedule);
    // An open window with nothing posted yet is checked again hourly: often
    // there is simply nothing to say, and an idle database should stay asleep.
    const due =
      window.open && latest.get(person.id) !== window.localDate
        ? lastRunAt
          ? new Date(Math.max(now.getTime(), lastRunAt.getTime() + 60 * 60_000))
          : now
        : nextMorningSummaryStart(now, person.schedule);
    if (!next || due < next) next = due;
  }
  return next;
}

/**
 * Post each person's morning summary once their own work day has started (in
 * the workspace time zone, or their Profile time zone if they chose it). The
 * message goes into their assistant conversation, so they can answer it
 * there. Ordinary news and reminders get a notification; optional reviews can
 * post quietly. An empty briefing stays silent.
 */
export async function postDueMorningSummaries(now: Date, workspace: WorkspaceSettings) {
  const candidates = await loadCandidates(workspace);
  const latest = await latestSummaryDates(candidates.map((person) => person.id));
  const due = candidates
    .map((person) => ({ person, window: morningSummaryWindow(now, person.schedule) }))
    .filter(({ person, window }) => window.open && latest.get(person.id) !== window.localDate);

  await readChatFor(
    due
      .filter(({ window }) => now.getTime() - window.opensAt.getTime() < READ_CHAT_FOR_MS)
      .map(({ person }) => person.id),
    now,
    workspace.timezone || "UTC"
  );

  let posted = 0;
  for (const { person, window } of due) {
    const todayIso = window.localDate;
    const [source, past, review] = await Promise.all([
      loadSource(person, person.schedule, window),
      db
        .select({
          localDate: assistantMorningSummaries.localDate,
          postedAt: assistantMorningSummaries.createdAt,
          items: assistantMorningSummaries.items,
        })
        .from(assistantMorningSummaries)
        .where(and(eq(assistantMorningSummaries.userId, person.id), sql`exists (
          select 1 from unnest(${assistantMorningSummaries.itemKeys}) as ordinary(key)
          where split_part(ordinary.key, ':', 1) in ('reply', 'follow_up', 'chat', 'task')
        )`))
        .orderBy(desc(assistantMorningSummaries.localDate))
        .limit(HISTORY_SUMMARIES),
      loadReview(person, window),
    ]);
    const composed = composeMorningSummary(source, past, review);
    if (!composed) continue;

    const messageId = uuidv7();
    // The unique (person, date) row is the guard against a second post: if
    // another tick got there first, roll back this message too.
    const inserted = await db
      .transaction(async (tx) => {
        await tx.insert(assistantMessages).values({
          id: messageId,
          userId: person.id,
          role: "assistant",
          content: composed.text,
          status: "complete",
        });
        const [row] = await tx
          .insert(assistantMorningSummaries)
          .values({
            userId: person.id,
            localDate: todayIso,
            messageId,
            items: composed.items,
            itemKeys: composed.keys,
          })
          .onConflictDoNothing({
            target: [assistantMorningSummaries.userId, assistantMorningSummaries.localDate],
          })
          .returning({ id: assistantMorningSummaries.id });
        if (!row) throw new AlreadyPosted();
        return true;
      })
      .catch((error) => {
        if (error instanceof AlreadyPosted) return false;
        throw error;
      });
    if (!inserted) continue;
    if (composed.notification) {
      await notify({
        userId: person.id,
        type: TYPE,
        title: "Your morning summary",
        body: composed.notification,
        link: "/assistant",
        data: { localDate: todayIso },
        eventKey: `${TYPE}:${person.id}:${todayIso}`,
        email: false,
      });
    }
    posted += 1;
  }
  return { considered: due.length, posted };
}

/** A conversational change affects only the settings the user approved. */
export async function patchMorningSummaryFor(userId: string, patch: {
  enabled?: boolean; teammatePace?: number; weeklyReview?: boolean;
}) {
  const values = {
    morningSummariesEnabled: patch.enabled,
    teammatePace: patch.teammatePace,
    weeklyReview: patch.weeklyReview,
  };
  await db
    .insert(assistantSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: assistantSettings.userId,
      set: { ...values, updatedAt: new Date() },
    });
}

export type MorningSummaryPreferences = {
  enabled: boolean;
  timeZone: "workspace" | "profile";
  /** Local "HH:MM", or null for the start of the workspace work day. */
  time: string | null;
  teammatePace: number;
  weeklyReview: boolean;
};

export async function morningSummaryPreferencesFor(
  userId: string
): Promise<MorningSummaryPreferences> {
  const [row] = await db
    .select({
      enabled: assistantSettings.morningSummariesEnabled,
      timeZone: assistantSettings.morningSummaryTimeZone,
      time: assistantSettings.morningSummaryTime,
      teammatePace: assistantSettings.teammatePace,
      weeklyReview: assistantSettings.weeklyReview,
    })
    .from(assistantSettings)
    .where(eq(assistantSettings.userId, userId))
    .limit(1);
  return {
    enabled: row?.enabled ?? true,
    timeZone: row?.timeZone === "profile" ? "profile" : "workspace",
    time: row?.time ?? null,
    teammatePace: normalizeTeammatePace(row?.teammatePace),
    weeklyReview: row?.weeklyReview ?? false,
  };
}

export async function setMorningSummaryPreferencesFor(
  userId: string,
  preferences: MorningSummaryPreferences
) {
  const time = parseLocalTime(preferences.time) === null ? null : preferences.time;
  const values = {
    morningSummariesEnabled: preferences.enabled,
    morningSummaryTimeZone: preferences.timeZone,
    morningSummaryTime: time,
    teammatePace: normalizeTeammatePace(preferences.teammatePace),
    weeklyReview: preferences.weeklyReview,
  };
  await db
    .insert(assistantSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: assistantSettings.userId,
      set: { ...values, updatedAt: new Date() },
    });
}
