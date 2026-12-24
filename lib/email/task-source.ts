import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { requireRole } from "@/lib/auth/operation-actor";
import { db } from "@/lib/db";
import { emailMessages, emailTaskSuggestions, taskEmailSources, tasks } from "@/lib/db/schema";
import type { TaskTransaction } from "@/lib/tasks/queue-service";

export function messageHref(threadId: string, messageId: string) {
  return `/correspondence/${threadId}?message=${messageId}#message-${messageId}`;
}

/** Resolve only after checking access. Shared task rows carry no email addresses or text. */
export async function taskSourceHref(taskId: string) {
  await requireRole("manager");
  if (!z.uuid().safeParse(taskId).success) return null;
  const [row] = await db.select({ threadId: emailMessages.threadId, messageId: emailMessages.id })
    .from(taskEmailSources).innerJoin(emailMessages, eq(emailMessages.id, taskEmailSources.messageId))
    .where(eq(taskEmailSources.taskId, taskId)).limit(1);
  if (row) return messageHref(row.threadId, row.messageId);
  // Existing forwarded and reviewed suggestions already retain an exact source.
  const [suggestion] = await db.select({ threadId: emailMessages.threadId, messageId: emailMessages.id })
    .from(emailTaskSuggestions).innerJoin(emailMessages, eq(emailMessages.id, emailTaskSuggestions.messageId))
    .where(eq(emailTaskSuggestions.createdTaskId, taskId)).limit(1);
  return suggestion ? messageHref(suggestion.threadId, suggestion.messageId) : null;
}

export async function previewEmailSource(messageId: string) {
  await requireRole("manager");
  const [row] = await db.select({
    threadId: emailMessages.threadId, subject: emailMessages.subject, sender: emailMessages.fromAddr,
    sent: emailMessages.sentAt, to: emailMessages.toAddrs, cc: emailMessages.ccAddrs,
  }).from(emailMessages).where(eq(emailMessages.id, z.uuid().parse(messageId))).limit(1);
  if (!row) throw new Error("This email is no longer available.");
  return [
    `Source email · ${row.subject || "No subject"}`,
    [row.sender, row.sent?.toISOString().slice(0, 10)].filter(Boolean).join(" · "),
    row.to?.length ? `To · ${row.to.join(", ")}` : null,
    row.cc?.length ? `Cc · ${row.cc.join(", ")}` : null,
    messageHref(row.threadId, messageId),
  ].filter(Boolean).join("\n");
}

/** Serialize two approvals for the same email, while allowing distinct asks. */
export async function checkTaskSource(tx: TaskTransaction, messageId: string, title: string, projectId: string | null) {
  const [message] = await tx.select({ id: emailMessages.id }).from(emailMessages)
    .where(eq(emailMessages.id, messageId)).for("update");
  if (!message) throw new Error("The source email is no longer available.");
  const [duplicate] = await tx.select({ id: tasks.id }).from(tasks)
    .leftJoin(taskEmailSources, eq(taskEmailSources.taskId, tasks.id))
    .leftJoin(emailTaskSuggestions, eq(emailTaskSuggestions.createdTaskId, tasks.id))
    .where(and(
      or(eq(taskEmailSources.messageId, messageId), eq(emailTaskSuggestions.messageId, messageId)),
      sql`${tasks.projectId} is not distinct from ${projectId}::uuid`,
      sql`lower(trim(${tasks.title})) = lower(trim(${title}::text))`,
    )).limit(1);
  if (duplicate) throw new Error("A task with this title already exists for this email and project. Open the existing task.");
}
