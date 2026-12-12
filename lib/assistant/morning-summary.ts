import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";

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
import type { WorkspaceSettings } from "@/lib/workspace/queries";
import {
  morningSummaryNotificationBody,
  composeMorningSummary,
  morningSummaryScheduleFor,
  morningSummaryWindow,
  nextMorningSummaryStart,
  parseLocalTime,
  shouldPostMorningSummary,
  type MorningSummarySchedule,
  type MorningSummarySource,
} from "./morning-summary-compose";

const TYPE = "assistant_morning_summary";

class AlreadyPosted extends Error {}

async function loadSource(
  person: { id: string; name: string; role: string },
  todayIso: string,
  now: Date,
  localHour: number
): Promise<MorningSummarySource> {
  const manager = canOwnReplyItems(person.role);
  const [replyRows, followUpRows, taskRows] = await Promise.all([
    manager
      ? db
          .select({
            id: emailReplyItems.id,
            threadId: emailReplyItems.threadId,
            counterpartyEmail: emailReplyItems.counterpartyEmail,
            summary: emailReplyItems.summary,
            askedAt: emailReplyItems.lastAskedAt,
            handedOffByUserId: emailReplyItems.handedOffByUserId,
            handedOffByName: sql<string | null>`(select ${user.name} from ${user} where ${user.id} = ${emailReplyItems.handedOffByUserId})`,
          })
          .from(emailReplyItems)
          .where(
            and(
              eq(emailReplyItems.ownerUserId, person.id),
              eq(emailReplyItems.status, "open"),
              eq(emailReplyItems.canWait, false),
              or(isNull(emailReplyItems.snoozedUntil), lte(emailReplyItems.snoozedUntil, now))
            )
          )
          // Oldest first: forgotten asks matter more than the newest ones.
          .orderBy(asc(emailReplyItems.lastAskedAt))
          .limit(20)
      : Promise.resolve([]),
    manager
      ? db
          .select({
            id: emailFollowUps.id,
            threadId: emailFollowUps.threadId,
            counterparty: emailFollowUps.counterparty,
            summary: emailFollowUps.summary,
          })
          .from(emailFollowUps)
          .where(
            and(
              eq(emailFollowUps.ownerUserId, person.id),
              isNull(emailFollowUps.resolvedAt),
              // Timestamps are stored as UTC without a zone; compare like the review queue.
              sql`coalesce(${emailFollowUps.snoozedUntil}, ${emailFollowUps.dueAt})
                <= (${now.toISOString()}::timestamptz at time zone 'UTC')`
            )
          )
          .orderBy(asc(emailFollowUps.dueAt))
          .limit(10)
      : Promise.resolve([]),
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
      .where(
        and(
          eq(tasks.assignedTo, person.id),
          ne(tasks.status, "done"),
          lte(tasks.dueDate, todayIso)
        )
      )
      .orderBy(asc(tasks.dueDate))
      .limit(20),
  ]);
  const names = await counterpartyNames(replyRows.map((row) => row.counterpartyEmail));
  return {
    userName: person.name,
    todayIso,
    localHour,
    replies: replyRows.map((row) => ({
      id: row.id,
      threadId: row.threadId,
      counterparty: row.counterpartyEmail
        ? (names.get(row.counterpartyEmail) ?? row.counterpartyEmail)
        : null,
      summary: row.summary,
      askedAt: row.askedAt,
      handedOffByName:
        row.handedOffByUserId && row.handedOffByUserId !== person.id
          ? row.handedOffByName
          : null,
    })),
    followUps: followUpRows,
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
 * there; one notification points to it. Nothing is posted when nothing needs
 * them, or when nothing changed since a recent summary.
 */
export async function postDueMorningSummaries(now: Date, workspace: WorkspaceSettings) {
  const candidates = await loadCandidates(workspace);
  const latest = await latestSummaryDates(candidates.map((person) => person.id));
  const due = candidates
    .map((person) => ({ person, window: morningSummaryWindow(now, person.schedule) }))
    .filter(({ person, window }) => window.open && latest.get(person.id) !== window.localDate);

  let posted = 0;
  for (const { person, window } of due) {
    const todayIso = window.localDate;
    const [source, [previous]] = await Promise.all([
      loadSource(person, todayIso, now, window.localHour),
      db
        .select({ keys: assistantMorningSummaries.itemKeys, localDate: assistantMorningSummaries.localDate })
        .from(assistantMorningSummaries)
        .where(and(eq(assistantMorningSummaries.userId, person.id), lt(assistantMorningSummaries.localDate, todayIso)))
        .orderBy(desc(assistantMorningSummaries.localDate))
        .limit(1),
    ]);
    const composed = composeMorningSummary(source, new Set(previous?.keys ?? []));
    if (!composed) continue;
    if (!shouldPostMorningSummary({ keys: composed.keys, previous: previous ?? null, todayIso })) continue;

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
    await notify({
      userId: person.id,
      type: TYPE,
      title: "Your morning summary",
      body: morningSummaryNotificationBody(composed.counts),
      link: "/assistant",
      data: { localDate: todayIso },
      eventKey: `${TYPE}:${person.id}:${todayIso}`,
      email: false,
    });
    posted += 1;
  }
  return { considered: due.length, posted };
}

export async function setMorningSummariesEnabledFor(userId: string, enabled: boolean) {
  await db
    .insert(assistantSettings)
    .values({ userId, morningSummariesEnabled: enabled })
    .onConflictDoUpdate({
      target: assistantSettings.userId,
      set: { morningSummariesEnabled: enabled, updatedAt: new Date() },
    });
}

export type MorningSummaryPreferences = {
  enabled: boolean;
  timeZone: "workspace" | "profile";
  /** Local "HH:MM", or null for the start of the workspace work day. */
  time: string | null;
};

export async function morningSummaryPreferencesFor(
  userId: string
): Promise<MorningSummaryPreferences> {
  const [row] = await db
    .select({
      enabled: assistantSettings.morningSummariesEnabled,
      timeZone: assistantSettings.morningSummaryTimeZone,
      time: assistantSettings.morningSummaryTime,
    })
    .from(assistantSettings)
    .where(eq(assistantSettings.userId, userId))
    .limit(1);
  return {
    enabled: row?.enabled ?? true,
    timeZone: row?.timeZone === "profile" ? "profile" : "workspace",
    time: row?.time ?? null,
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
  };
  await db
    .insert(assistantSettings)
    .values({ userId, ...values })
    .onConflictDoUpdate({
      target: assistantSettings.userId,
      set: { ...values, updatedAt: new Date() },
    });
}
