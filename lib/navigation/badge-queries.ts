import "server-only";

import { and, eq, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";

import { db } from "@/lib/db";
import {
  assistantMessages,
  assistantReads,
  channelReads,
  chatChannelMembers,
  chatChannels,
  chatMessages,
  printPayments,
  projects,
  standupRuns,
  standups,
  tasks,
} from "@/lib/db/schema";
import { channelAccessCondition } from "@/lib/chat/access-sql";
import { canManage } from "@/lib/auth/policy";
import { listPendingEmailTaskSuggestionsForUser } from "@/lib/email/task-suggestions";
import { externalFollowUpEffectiveDueAt, listMyExternalFollowUps } from "@/lib/email/follow-ups";
import { countReplyItemsNeedingOwner } from "@/lib/email/reply-items";
import { countDueWorkTasks, type NavigationBadgeCounts } from "./badges";
import { countThreadsNeedingReview } from "@/lib/email/queries";

/** No channel bootstrapping, message bodies, or per-channel queries on this feed. */
async function unreadChatCount(userId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(${chatMessages.id})::int` })
    .from(chatChannels)
    .leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .leftJoin(chatChannelMembers, and(
      eq(chatChannelMembers.channelId, chatChannels.id),
      eq(chatChannelMembers.userId, userId)
    ))
    .leftJoin(channelReads, and(
      eq(channelReads.channelId, chatChannels.id),
      eq(channelReads.userId, userId)
    ))
    .innerJoin(chatMessages, and(
      eq(chatMessages.channelId, chatChannels.id),
      isNull(chatMessages.deletedAt),
      // Deleted authors' messages still count; the current user's own never do.
      or(isNull(chatMessages.userId), ne(chatMessages.userId, userId)),
      sql`${chatMessages.id} > coalesce(${channelReads.lastReadMessageId}, '00000000-0000-0000-0000-000000000000'::uuid)`
    ))
    .where(and(
      ne(chatChannels.kind, "standup"),
      channelAccessCondition(userId),
      or(
        and(eq(chatChannels.kind, "project"), notInArray(projects.status, ["completed", "cancelled"])),
        and(isNull(chatChannels.projectId), eq(chatChannels.kind, "general")),
        and(isNull(chatChannels.projectId), eq(chatChannelMembers.userId, userId))
      )
    ));
  return row.count;
}

/**
 * The assistant's messages the person has not seen yet: replies that finished
 * while they were away, morning summaries, and changes waiting for approval.
 * Their own messages and hidden tool steps never count.
 */
async function unreadAssistantCount(userId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(assistantMessages)
    .where(and(
      eq(assistantMessages.userId, userId),
      eq(assistantMessages.role, "assistant"),
      // Only what the conversation shows: text, or an approval request.
      or(sql`${assistantMessages.content} ~ '\\S'`, eq(assistantMessages.status, "awaiting_approval")),
      // A subquery, not a join, so the (user, id) index reads only the unread
      // rows instead of every message in a long conversation.
      sql`${assistantMessages.id} > coalesce(
        (select ${assistantReads.lastReadMessageId} from ${assistantReads} where ${assistantReads.userId} = ${userId}),
        '00000000-0000-0000-0000-000000000000'::uuid
      )`
    ));
  return row.count;
}

async function openStandupCount(userId: string, now: Date) {
  const [row] = await db.select({ count: sql<number>`count(*)::int` })
    .from(standupRuns)
    .innerJoin(standups, eq(standups.id, standupRuns.standupId))
    .where(and(
      eq(standupRuns.userId, userId),
      eq(standupRuns.status, "in_progress"),
      eq(standups.isActive, true),
      sql`${standupRuns.channelId} is not null`,
      sql`${standupRuns.runDate} = (${now.toISOString()}::timestamptz at time zone ${standups.timezone})::date`
    ));
  return row.count;
}

/** Viewer always comes from the server session; no client-supplied identity. */
export async function getNavigationBadgeCounts(
  viewer: { id: string; role?: string | null },
  timeZone: string,
  now = new Date()
): Promise<NavigationBadgeCounts> {
  const [work, suggestions, followUps, chat, standupCount, correspondence, repliesOwed, assistant] = await Promise.all([
    db.select({
      status: tasks.status,
      assignedTo: tasks.assignedTo,
      dueDate: tasks.dueDate,
      printPaymentStatus: printPayments.status,
      printWireRequestedAt: printPayments.wireRequestedAt,
      printPaymentDueDate: printPayments.dueDate,
      printPaymentNeededByDate: printPayments.neededByDate,
    }).from(tasks)
      .leftJoin(printPayments, eq(printPayments.id, tasks.printPaymentId))
      .where(and(eq(tasks.assignedTo, viewer.id), ne(tasks.status, "done"))),
    // Reuse the review queue's stale-forward filtering so hidden suggestions
    // cannot leave a badge that the person has no way to clear.
    listPendingEmailTaskSuggestionsForUser(viewer.id),
    canManage(viewer.role) ? listMyExternalFollowUps(viewer.id) : Promise.resolve([]),
    unreadChatCount(viewer.id),
    openStandupCount(viewer.id, now),
    canManage(viewer.role) ? countThreadsNeedingReview(now) : Promise.resolve(0),
    canManage(viewer.role) ? countReplyItemsNeedingOwner(viewer.id, now) : Promise.resolve(0),
    unreadAssistantCount(viewer.id),
  ]);
  return {
    dueTasks: countDueWorkTasks(work, viewer.id, formatInTimeZone(now, timeZone, "yyyy-MM-dd"), timeZone),
    taskSuggestions: suggestions.length,
    // Email follow-through in My Work: due follow-ups plus replies owed.
    followUps:
      followUps.filter((item) => externalFollowUpEffectiveDueAt(item) <= now).length +
      repliesOwed,
    chat,
    standups: standupCount,
    correspondence,
    assistant,
  };
}
