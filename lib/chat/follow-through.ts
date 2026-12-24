import "server-only";

import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { resolveOpenRouterApiKey } from "@/lib/ai/keys";
import { aiStructured } from "@/lib/ai/openrouter";
import { getAiUsageSettings } from "@/lib/ai/usage";
import { db } from "@/lib/db";
import {
  chatChannels,
  chatFollowThroughItems,
  chatFollowThroughReads,
  chatMessages,
  projects,
  tasks,
  user,
} from "@/lib/db/schema";
import { JEV_VERSION_1_16, jevJudge } from "@/lib/ai/typesafe";
import { channelAccessCondition } from "./access-sql";
import { chatItemCheckQuestions, chatItemCheckState, shouldDropChatItem } from "./follow-through-jev";
import {
  buildChatFollowThroughContent,
  CHAT_FOLLOW_THROUGH_LIMITS,
  CHAT_FOLLOW_THROUGH_SCHEMA,
  CHAT_FOLLOW_THROUGH_SYSTEM_PROMPT,
  qualifyChatFollowThrough,
  type ChatFollowThroughInput,
  type ChatFollowThroughItem,
  type ChatFollowThroughKind,
} from "./follow-through-policy";

const HOUR_MS = 60 * 60_000;
/** The first read of a conversation looks back this far, and no further. */
const FIRST_READ_MS = 7 * 24 * HOUR_MS;
/**
 * The morning job looks again every few minutes while someone's window is
 * open. A conversation is read at most this often, so each teammate's morning
 * gets a fresh read and nothing in between does.
 */
const READ_AGAIN_MS = 6 * HOUR_MS;
/** An item nobody acted on leaves the list this long after it was said or due. */
const KEEP_DAYS = 14;
const CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 45_000;
/** Summaries wait for this read, so it stops starting new conversations here. */
const READ_FOR_MS = 60_000;

/** Admins decide in Settings ▸ AI whether the assistant may read chat. */
export async function assistantMayReadChat(): Promise<boolean> {
  return (await getAiUsageSettings()).assistantChatEnabled;
}

const liveMessage = and(isNull(chatMessages.deletedAt), eq(chatMessages.status, "sent"));
const person = and(eq(user.isActive, true), eq(user.isBot, false));

/** Conversations with something new that at least one of these people can read. */
async function unreadChannels(userIds: string[], now: Date) {
  return db
    .select({
      id: chatChannels.id,
      kind: chatChannels.kind,
      name: chatChannels.name,
      projectId: chatChannels.projectId,
      projectTitle: projects.title,
      through: chatFollowThroughReads.throughMessageId,
    })
    .from(chatChannels)
    .leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .leftJoin(chatFollowThroughReads, eq(chatFollowThroughReads.channelId, chatChannels.id))
    .where(
      and(
        // A standup conversation is questions from the bot, already reported on.
        ne(chatChannels.kind, "standup"),
        or(
          isNull(chatFollowThroughReads.readAt),
          sql`${chatFollowThroughReads.readAt} < ${new Date(now.getTime() - READ_AGAIN_MS).toISOString()}::timestamptz at time zone 'UTC'`
        ),
        sql`exists (
          select 1 from ${chatMessages}
          where ${chatMessages.channelId} = ${chatChannels.id}
            and ${liveMessage}
            and ${newerThanRead(now)}
        )`,
        sql`exists (
          select 1 from ${user}
          where ${inArray(user.id, userIds)} and ${person} and ${channelAccessCondition(user.id)}
        )`
      )
    );
}

/** Message ids sort by time, so the last one read is the whole bookmark. */
function newerThanRead(now: Date) {
  const since = new Date(now.getTime() - FIRST_READ_MS).toISOString();
  return or(
    gt(chatMessages.id, chatFollowThroughReads.throughMessageId),
    and(
      isNull(chatFollowThroughReads.throughMessageId),
      sql`${chatMessages.createdAt} >= ${since}::timestamptz at time zone 'UTC'`
    )
  );
}

type Channel = Awaited<ReturnType<typeof unreadChannels>>[number];

const messageColumns = {
  id: chatMessages.id,
  userId: chatMessages.userId,
  content: chatMessages.content,
  createdAt: chatMessages.createdAt,
  replyToId: chatMessages.replyToId,
};

function withText(rows: { id: string; userId: string | null; content: string | null; createdAt: Date; replyToId: string | null }[]) {
  return rows
    .filter((row): row is typeof row & { content: string } => !!row.content?.trim())
    .map((row) => ({ ...row, content: row.content.trim() }));
}

async function loadConversation(channel: Channel, timeZone: string, now: Date) {
  const inChannel = and(eq(chatMessages.channelId, channel.id), liveMessage);
  // Newest first, so a very busy conversation keeps what is most likely open.
  const newest = await db
    .select(messageColumns)
    .from(chatMessages)
    .leftJoin(chatFollowThroughReads, eq(chatFollowThroughReads.channelId, chatMessages.channelId))
    .where(and(inChannel, newerThanRead(now)))
    .orderBy(desc(chatMessages.id))
    .limit(CHAT_FOLLOW_THROUGH_LIMITS.newMessages);
  if (!newest.length) return null;
  const latest = withText(newest.reverse());
  const through = newest[newest.length - 1].id;

  const [earlier, people, openItems, added] = await Promise.all([
    db
      .select(messageColumns)
      .from(chatMessages)
      .where(and(inChannel, sql`${chatMessages.id} < ${newest[0].id}`))
      .orderBy(desc(chatMessages.id))
      .limit(CHAT_FOLLOW_THROUGH_LIMITS.earlierMessages),
    db
      .select({ id: user.id, name: user.name })
      .from(user)
      .innerJoin(chatChannels, eq(chatChannels.id, channel.id))
      .where(and(person, channelAccessCondition(user.id)))
      .orderBy(asc(user.name)),
    db
      .select({
        id: chatFollowThroughItems.id,
        ownerUserId: chatFollowThroughItems.ownerUserId,
        title: chatFollowThroughItems.title,
      })
      .from(chatFollowThroughItems)
      .where(and(eq(chatFollowThroughItems.channelId, channel.id), eq(chatFollowThroughItems.status, "open")))
      .orderBy(desc(chatFollowThroughItems.createdAt))
      .limit(30),
    // Tasks people added from this conversation, under the words used here.
    db
      .select({
        id: tasks.id,
        title: chatFollowThroughItems.title,
        assignedTo: tasks.assignedTo,
        dueDate: tasks.dueDate,
      })
      .from(chatFollowThroughItems)
      .innerJoin(tasks, eq(tasks.id, chatFollowThroughItems.taskId))
      .where(and(eq(chatFollowThroughItems.channelId, channel.id), ne(tasks.status, "done")))
      .orderBy(desc(chatFollowThroughItems.createdAt))
      .limit(20),
  ]);
  // Personal tasks stay out of the request: the other people in the
  // conversation cannot see them, and may own the next item in the answer.
  const known = new Set(added.map((task) => task.id));
  const projectTasks = people.length
    ? await db
        .select({ id: tasks.id, title: tasks.title, assignedTo: tasks.assignedTo, dueDate: tasks.dueDate })
        .from(tasks)
        .where(
          and(
            ne(tasks.status, "done"),
            inArray(tasks.assignedTo, people.map((p) => p.id)),
            channel.projectId ? eq(tasks.projectId, channel.projectId) : isNotNull(tasks.projectId)
          )
        )
        .orderBy(desc(tasks.updatedAt))
        .limit(CHAT_FOLLOW_THROUGH_LIMITS.openTasks)
    : [];
  const openTasks = [...added, ...projectTasks.filter((task) => !known.has(task.id))];

  const input: ChatFollowThroughInput = {
    conversation: {
      kind: channel.kind === "standup" ? "custom" : channel.kind,
      name: channel.kind === "direct" ? null : channel.name,
      projectTitle: channel.projectTitle,
    },
    timeZone,
    now,
    people,
    earlier: withText(earlier.reverse()),
    latest,
    openTasks,
    openItems,
  };
  return { input, through };
}

/** Drop what a second, independent look says is not owed. See follow-through-jev.ts. */
async function checkItems(input: ChatFollowThroughInput, items: ChatFollowThroughItem[], channel: Channel) {
  const kept = await Promise.all(
    items.map(async (item) => {
      const judgment = await jevJudge({
        model: JEV_VERSION_1_16,
        state: chatItemCheckState(input, item),
        questions: chatItemCheckQuestions(),
        timeoutMs: 10_000,
        metering: {
          scope: "workspace",
          feature: "chat",
          operation: "check_follow_through",
          taskKey: "chat_follow_through",
          projectId: channel.projectId,
          entityType: "chat_channel",
          entityId: channel.id,
        },
        decide: (result) => (shouldDropChatItem(result.answers) ? "drop" : "keep"),
      });
      return !shouldDropChatItem(judgment?.answers);
    })
  );
  return items.filter((_, index) => kept[index]);
}

async function readConversation(channel: Channel, timeZone: string, now: Date): Promise<number> {
  const loaded = await loadConversation(channel, timeZone, now);
  if (!loaded) return 0;
  const { input, through } = loaded;
  const result = input.latest.length
    ? qualifyChatFollowThrough(
        await aiStructured(
          "chat_follow_through",
          [
            { role: "system", content: CHAT_FOLLOW_THROUGH_SYSTEM_PROMPT },
            { role: "user", content: buildChatFollowThroughContent(input) },
          ],
          CHAT_FOLLOW_THROUGH_SCHEMA,
          {
            timeoutMs: CALL_TIMEOUT_MS,
            metering: {
              scope: "workspace",
              feature: "chat",
              operation: "follow_through",
              projectId: channel.projectId,
              entityType: "chat_channel",
              entityId: channel.id,
              metadata: { messages: input.latest.length },
            },
          }
        ),
        input
      )
    : { items: [], settledItemIds: [] };

  const items = await checkItems(input, result.items, channel);

  return db.transaction(async (tx) => {
    // Move the bookmark only if nobody else moved it since this read began.
    const [claimed] = await tx
      .insert(chatFollowThroughReads)
      .values({ channelId: channel.id, throughMessageId: through, readAt: now })
      .onConflictDoUpdate({
        target: chatFollowThroughReads.channelId,
        set: { throughMessageId: through, readAt: now },
        setWhere: channel.through
          ? eq(chatFollowThroughReads.throughMessageId, channel.through)
          : sql`false`,
      })
      .returning({ channelId: chatFollowThroughReads.channelId });
    if (!claimed) return 0;
    if (result.settledItemIds.length) {
      await tx
        .update(chatFollowThroughItems)
        .set({ status: "settled", closedAt: now })
        .where(
          and(
            inArray(chatFollowThroughItems.id, result.settledItemIds),
            eq(chatFollowThroughItems.channelId, channel.id),
            eq(chatFollowThroughItems.status, "open")
          )
        );
    }
    if (items.length) {
      await tx
        .insert(chatFollowThroughItems)
        .values(items.map((item) => ({ ...item, channelId: channel.id })));
    }
    return items.length;
  });
}

/**
 * Read what is new in these people's conversations, before their morning
 * summaries are put together. A conversation is read once for everyone in it.
 * Never throws: a summary without chat beats no summary, and an unread
 * conversation is tried again next time.
 */
export async function readChatFor(
  userIds: string[],
  now: Date,
  timeZone: string
): Promise<{ read: number; found: number; failed: number }> {
  const report = { read: 0, found: 0, failed: 0 };
  if (!userIds.length) return report;
  try {
    if (!(await assistantMayReadChat()) || !(await resolveOpenRouterApiKey())) return report;
    const queue = await unreadChannels(userIds, now);
    const stopAt = Date.now() + READ_FOR_MS;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        for (let channel = queue.shift(); channel && Date.now() < stopAt; channel = queue.shift()) {
          try {
            const found = await readConversation(channel, timeZone, now);
            report.found += found;
            report.read += 1;
          } catch (error) {
            report.failed += 1;
            console.error(
              `Reading chat ${channel.id} for follow-through failed:`,
              error instanceof Error ? error.message : "unknown error"
            );
          }
        }
      })
    );
  } catch (error) {
    console.error("Reading chat for follow-through failed:", error);
  }
  return report;
}

// ── what the owner sees ──────────────────────────────────────────────────────

export type ChatFollowThroughView = {
  id: string;
  channelId: string;
  kind: ChatFollowThroughKind;
  title: string;
  dueDate: string | null;
  projectId: string | null;
  /** "Direct message", "#layout", or "River Songs · #general". */
  conversation: string;
  /** Who wrote the message. Null when the owner did (their own promise). */
  from: string | null;
  saidAt: Date;
};

const author = alias(user, "follow_through_author");

/**
 * The one rule for who sees an item: its owner, while it is open and recent,
 * while they can still read the conversation, and while the message has not
 * been deleted. `listChatFollowThrough` adds the admin setting.
 */
function visibleTo(userId: string) {
  return and(
    eq(chatFollowThroughItems.ownerUserId, userId),
    eq(chatFollowThroughItems.status, "open"),
    isNull(chatMessages.deletedAt),
    sql`coalesce(${chatFollowThroughItems.dueDate}, ${chatMessages.createdAt}::date) > current_date - ${KEEP_DAYS}::int`,
    channelAccessCondition(userId)
  );
}

export async function listChatFollowThrough(
  userId: string,
  options: { ids?: string[]; limit?: number } = {}
): Promise<ChatFollowThroughView[]> {
  if (options.ids?.length === 0 || !(await assistantMayReadChat())) return [];
  const rows = await db
    .select({
      id: chatFollowThroughItems.id,
      channelId: chatFollowThroughItems.channelId,
      kind: chatFollowThroughItems.kind,
      title: chatFollowThroughItems.title,
      dueDate: chatFollowThroughItems.dueDate,
      projectId: chatChannels.projectId,
      projectTitle: projects.title,
      channelKind: chatChannels.kind,
      channelName: chatChannels.name,
      authorId: chatMessages.userId,
      authorName: author.name,
      saidAt: chatMessages.createdAt,
    })
    .from(chatFollowThroughItems)
    .innerJoin(chatMessages, eq(chatMessages.id, chatFollowThroughItems.messageId))
    .innerJoin(chatChannels, eq(chatChannels.id, chatFollowThroughItems.channelId))
    .leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .leftJoin(author, eq(author.id, chatMessages.userId))
    .leftJoin(tasks, eq(tasks.id, chatFollowThroughItems.taskId))
    .where(
      and(
        visibleTo(userId),
        // Work with a task is followed there, so the task is not suggested
        // twice. If that task is deleted, the item comes back on its own.
        isNull(tasks.id),
        options.ids ? inArray(chatFollowThroughItems.id, options.ids) : undefined
      )
    )
    .orderBy(sql`${chatFollowThroughItems.dueDate} asc nulls last`, asc(chatMessages.createdAt))
    .limit(options.limit ?? 20);
  return rows.map(({ authorId, authorName, channelKind, channelName, projectTitle, ...row }) => ({
    ...row,
    conversation:
      channelKind === "direct"
        ? "Direct message"
        : projectTitle
          ? `${projectTitle} · #${channelName}`
          : `#${channelName}`,
    from: authorId === userId ? null : (authorName ?? "A former teammate"),
  }));
}

/** The owner finished it, or added a task for it. False when already closed. */
export async function closeChatFollowThrough(
  id: string,
  userId: string,
  taskId: string | null = null
): Promise<boolean> {
  const rows = await db
    .update(chatFollowThroughItems)
    .set({ status: "done", taskId, closedAt: new Date() })
    .where(ownOpenItem(id, userId))
    .returning({ id: chatFollowThroughItems.id });
  return rows.length > 0;
}

/**
 * Turn an item into the owner's task. The item is closed first, so a second
 * tap cannot add a second task, and reopened if the task could not be saved.
 */
export async function addTaskForChatFollowThrough(
  id: string,
  userId: string,
  create: (item: ChatFollowThroughView) => Promise<string | null>
): Promise<{ taskId: string } | "gone" | "failed"> {
  const [item] = await listChatFollowThrough(userId, { ids: [id] });
  if (!item || !(await closeChatFollowThrough(id, userId))) return "gone";
  let taskId: string | null = null;
  try {
    taskId = await create(item);
  } finally {
    await db
      .update(chatFollowThroughItems)
      .set(taskId ? { taskId } : { status: "open", closedAt: null })
      .where(and(eq(chatFollowThroughItems.id, id), eq(chatFollowThroughItems.ownerUserId, userId)));
  }
  return taskId ? { taskId } : "failed";
}

function ownOpenItem(id: string, userId: string) {
  return and(
    eq(chatFollowThroughItems.id, id),
    eq(chatFollowThroughItems.ownerUserId, userId),
    eq(chatFollowThroughItems.status, "open")
  );
}
