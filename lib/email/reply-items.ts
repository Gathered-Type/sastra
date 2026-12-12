import "server-only";

import { alias } from "drizzle-orm/pg-core";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";

import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  emailReplyItems,
  emailThreadProjects,
  emailThreads,
  projects,
  user,
} from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { addBusinessDaysInTimeZone } from "./follow-up-policy";
import {
  canOwnReplyItems,
  type ReplyItemKind,
  type ReplyItemResolution,
  type ReplyItemStatus,
  type ReplyOwnerReason,
} from "./reply-tracking-policy";
import { clearReplyItemNotifications, counterpartyNames } from "./reply-tracking";

export type ReplyItemView = {
  id: string;
  threadId: string;
  threadSubject: string | null;
  kind: ReplyItemKind;
  summary: string;
  evidence: string;
  counterpartyEmail: string | null;
  counterpartyName: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  ownerReason: ReplyOwnerReason | null;
  handedOffByName: string | null;
  handedOffAt: Date | null;
  canWait: boolean;
  status: ReplyItemStatus;
  resolution: ReplyItemResolution | null;
  resolutionNote: string | null;
  resolvedAt: Date | null;
  resolvedByName: string | null;
  askedAt: Date;
  dueAt: Date | null;
  snoozedUntil: Date | null;
  projectSlug: string | null;
  projectTitle: string | null;
};

const owner = alias(user, "reply_owner");
const handedOffBy = alias(user, "reply_handed_off_by");
const resolvedBy = alias(user, "reply_resolved_by");

/** The project a thread was first linked to, for a link back from the item. */
const firstProject = sql<{ slug: string; title: string } | null>`(
  select json_build_object('slug', ${projects.slug}, 'title', ${projects.title})
  from ${emailThreadProjects}
  join ${projects} on ${projects.id} = ${emailThreadProjects.projectId}
  where ${emailThreadProjects.threadId} = ${emailReplyItems.threadId}
  order by ${emailThreadProjects.createdAt} asc
  limit 1
)`;

function baseQuery() {
  return db
    .select({
      id: emailReplyItems.id,
      threadId: emailReplyItems.threadId,
      threadSubject: emailThreads.subject,
      kind: emailReplyItems.kind,
      summary: emailReplyItems.summary,
      evidence: emailReplyItems.evidence,
      counterpartyEmail: emailReplyItems.counterpartyEmail,
      ownerUserId: emailReplyItems.ownerUserId,
      ownerName: owner.name,
      ownerReason: emailReplyItems.ownerReason,
      handedOffByName: handedOffBy.name,
      handedOffAt: emailReplyItems.handedOffAt,
      canWait: emailReplyItems.canWait,
      status: emailReplyItems.status,
      resolution: emailReplyItems.resolution,
      resolutionNote: emailReplyItems.resolutionNote,
      resolvedAt: emailReplyItems.resolvedAt,
      resolvedByName: resolvedBy.name,
      askedAt: emailReplyItems.lastAskedAt,
      dueAt: emailReplyItems.dueAt,
      snoozedUntil: emailReplyItems.snoozedUntil,
      project: firstProject,
    })
    .from(emailReplyItems)
    .innerJoin(emailThreads, eq(emailThreads.id, emailReplyItems.threadId))
    .leftJoin(owner, eq(owner.id, emailReplyItems.ownerUserId))
    .leftJoin(handedOffBy, eq(handedOffBy.id, emailReplyItems.handedOffByUserId))
    .leftJoin(resolvedBy, eq(resolvedBy.id, emailReplyItems.resolvedByUserId))
    .$dynamic();
}

type BaseRow = Awaited<ReturnType<ReturnType<typeof baseQuery>["execute"]>>[number];

async function toViews(rows: BaseRow[]): Promise<ReplyItemView[]> {
  const names = await counterpartyNames(rows.map((row) => row.counterpartyEmail));
  return rows.map(({ project, ...row }) => ({
    ...row,
    counterpartyName: row.counterpartyEmail ? (names.get(row.counterpartyEmail) ?? null) : null,
    projectSlug: project?.slug ?? null,
    projectTitle: project?.title ?? null,
  }));
}

/** When an item asks for attention: its snooze, else its reminder time. */
export function replyItemEffectiveDue(item: {
  dueAt: Date | null;
  snoozedUntil: Date | null;
}): Date | null {
  return item.snoozedUntil ?? item.dueAt;
}

const effectiveDueSql = sql`coalesce(${emailReplyItems.snoozedUntil}, ${emailReplyItems.dueAt})`;

/** Open replies one manager owes, most urgent first. */
export async function listOpenReplyItemsForOwner(userId: string): Promise<ReplyItemView[]> {
  await requireRole("manager");
  const rows = await baseQuery()
    .where(and(eq(emailReplyItems.ownerUserId, userId), eq(emailReplyItems.status, "open")))
    .orderBy(sql`${effectiveDueSql} asc nulls last`, asc(emailReplyItems.lastAskedAt));
  return toViews(rows);
}

/** Open replies on one thread, then the most recent settled ones for context. */
export async function listReplyItemsForThread(threadId: string): Promise<ReplyItemView[]> {
  await requireRole("manager");
  const rows = await baseQuery()
    .where(eq(emailReplyItems.threadId, threadId))
    .orderBy(
      sql`case when ${emailReplyItems.status} = 'open' then 0 else 1 end`,
      asc(emailReplyItems.canWait),
      asc(emailReplyItems.lastAskedAt)
    )
    .limit(20);
  return toViews(rows);
}

/** Open replies on any thread linked to a project. */
export async function listOpenReplyItemsForProject(projectId: string): Promise<ReplyItemView[]> {
  await requireRole("manager");
  const rows = await baseQuery()
    .innerJoin(
      emailThreadProjects,
      and(
        eq(emailThreadProjects.threadId, emailReplyItems.threadId),
        eq(emailThreadProjects.projectId, projectId)
      )
    )
    .where(eq(emailReplyItems.status, "open"))
    .orderBy(sql`${effectiveDueSql} asc nulls last`, asc(emailReplyItems.lastAskedAt));
  return toViews(rows);
}

/**
 * Replies counted on My Work's badge: owned, open, not marked as able to
 * wait, and not snoozed into the future.
 */
export async function countReplyItemsNeedingOwner(userId: string, now = new Date()) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(emailReplyItems)
    .where(
      and(
        eq(emailReplyItems.ownerUserId, userId),
        eq(emailReplyItems.status, "open"),
        eq(emailReplyItems.canWait, false),
        or(isNull(emailReplyItems.snoozedUntil), lte(emailReplyItems.snoozedUntil, now))
      )
    );
  return row?.count ?? 0;
}

// ── changes made by people ───────────────────────────────────────────────────

async function finish(
  id: string,
  actorId: string,
  resolution: Extract<ReplyItemResolution, "marked_done" | "dismissed">,
  note: string | null
) {
  const now = new Date();
  const [row] = await db
    .update(emailReplyItems)
    .set({
      status: resolution === "dismissed" ? "dismissed" : "done",
      resolution,
      resolvedByUserId: actorId,
      resolutionNote: note,
      resolvedAt: now,
      updatedAt: now,
    })
    .where(and(eq(emailReplyItems.id, id), eq(emailReplyItems.status, "open")))
    .returning({ id: emailReplyItems.id, threadId: emailReplyItems.threadId });
  if (row) await clearReplyItemNotifications([row.id]);
  return row ?? null;
}

export function markReplyItemDone(id: string, actorId: string) {
  return finish(id, actorId, "marked_done", null);
}

/** Dismissing says the item was never a real reply owed; the reason is kept. */
export function dismissReplyItem(id: string, actorId: string, reason: string | null) {
  return finish(id, actorId, "dismissed", reason?.trim().slice(0, 300) || null);
}

export async function snoozeReplyItem(id: string, businessDays: number) {
  const settings = await getWorkspaceSettings();
  const until = addBusinessDaysInTimeZone({
    from: new Date(),
    businessDays,
    workDays: settings.workDays,
    timeZone: settings.timezone,
  });
  const [row] = await db
    .update(emailReplyItems)
    .set({ snoozedUntil: until, notifiedAt: null, updatedAt: new Date() })
    .where(and(eq(emailReplyItems.id, id), eq(emailReplyItems.status, "open")))
    .returning({ id: emailReplyItems.id, threadId: emailReplyItems.threadId });
  if (row) await clearReplyItemNotifications([row.id]);
  return row ? { ...row, until } : null;
}

/** Give an item to another manager; the reminder clock restarts for them. */
export async function reassignReplyItem(id: string, ownerUserId: string) {
  const [target] = await db
    .select({ id: user.id, role: user.role, isActive: user.isActive, isBot: user.isBot })
    .from(user)
    .where(eq(user.id, ownerUserId))
    .limit(1);
  if (!target || !target.isActive || target.isBot || !canOwnReplyItems(String(target.role))) {
    throw new Error("Choose an active manager to own this reply.");
  }
  const settings = await getWorkspaceSettings();
  const now = new Date();
  const [current] = await db
    .select({ canWait: emailReplyItems.canWait })
    .from(emailReplyItems)
    .where(eq(emailReplyItems.id, id))
    .limit(1);
  const [row] = await db
    .update(emailReplyItems)
    .set({
      ownerUserId,
      ownerReason: "manual",
      dueAt: current?.canWait
        ? null
        : addBusinessDaysInTimeZone({
            from: now,
            businessDays: settings.replyReminderBusinessDays,
            workDays: settings.workDays,
            timeZone: settings.timezone,
          }),
      snoozedUntil: null,
      notifiedAt: null,
      updatedAt: now,
    })
    .where(
and(eq(emailReplyItems.id, id), eq(emailReplyItems.status, "open"))
    )
    .returning({ id: emailReplyItems.id, threadId: emailReplyItems.threadId });
  if (row) await clearReplyItemNotifications([row.id]);
  return row ?? null;
}

/** Thread id for each item, so callers can check the item still exists. */
export async function replyItemThreads(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db
    .select({ id: emailReplyItems.id, threadId: emailReplyItems.threadId })
    .from(emailReplyItems)
    .where(inArray(emailReplyItems.id, ids));
  return new Map(rows.map((row) => [row.id, row.threadId]));
}


/** Teammates who can own a reply owed (correspondence is manager-only). */
export async function listReplyOwners(): Promise<Array<{ id: string; name: string }>> {
  const rows = await db
    .select({ id: user.id, name: user.name, role: user.role })
    .from(user)
    .where(and(eq(user.isActive, true), eq(user.isBot, false)))
    .orderBy(asc(user.name));
  return rows
    .filter((row) => canOwnReplyItems(String(row.role)))
    .map(({ id, name }) => ({ id, name }));
}
