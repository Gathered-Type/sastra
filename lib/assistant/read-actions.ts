"use server";

import { and, eq, exists, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { MORNING_SUMMARY_NOTIFICATION_TYPE } from "@/lib/assistant/morning-summary-compose";
import { requireUser } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  assistantMessages,
  assistantMorningSummaries,
  assistantReads,
  notifications,
} from "@/lib/db/schema";

/**
 * Save the newest message the person has seen in their own assistant
 * conversation. The Assistant menu badge counts only what comes after it, and
 * the bell alert for each morning summary up to it is marked read.
 */
export async function markAssistantRead(lastMessageId: string) {
  const { user } = await requireUser();
  const id = z.uuid().parse(lastMessageId);
  const readAt = new Date();
  // A receipt only changes read indicators. Revalidating here would send the
  // transcript back to a page where the person may already be typing.
  return db.transaction(async (tx) => {
    const [message] = await tx
      .select({ id: assistantMessages.id })
      .from(assistantMessages)
      .where(and(eq(assistantMessages.id, id), eq(assistantMessages.userId, user.id)))
      .limit(1);
    if (!message) throw new Error("Message not found in your assistant conversation.");

    const [cursor] = await tx
      .insert(assistantReads)
      .values({ userId: user.id, lastReadMessageId: id, updatedAt: readAt })
      .onConflictDoUpdate({
        target: assistantReads.userId,
        set: {
          // Older tabs and delayed requests must not move the read position backward.
          lastReadMessageId: sql`greatest(${assistantReads.lastReadMessageId}, ${id}::uuid)`,
          updatedAt: readAt,
        },
      })
      .returning({ lastMessageId: assistantReads.lastReadMessageId });

    // A summary alert names its date. The person's one summary for that date
    // links it to the message, the way chat alerts carry their message id.
    const seenSummary = tx
      .select({ id: assistantMorningSummaries.id })
      .from(assistantMorningSummaries)
      .where(and(
        eq(assistantMorningSummaries.userId, user.id),
        sql`${assistantMorningSummaries.localDate} = (${notifications.data} ->> 'localDate')`,
        lte(assistantMorningSummaries.messageId, cursor.lastMessageId ?? id)
      ));
    const acknowledged = await tx
      .update(notifications)
      .set({ readAt })
      .where(and(
        eq(notifications.userId, user.id),
        isNull(notifications.readAt),
        eq(notifications.type, MORNING_SUMMARY_NOTIFICATION_TYPE),
        exists(seenSummary)
      ))
      .returning({ id: notifications.id });
    return {
      userId: user.id,
      readAt: readAt.toISOString(),
      notificationIds: acknowledged.map((row) => row.id),
    };
  });
}
