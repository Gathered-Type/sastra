import "server-only";

import { and, desc, eq, gte, ilike, isNull, or, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { chatChannelMembers, chatChannels, chatMessages, projects, user } from "@/lib/db/schema";
import { channelAccessCondition } from "./access-sql";

const MAX_MESSAGES = 80;
const MAX_CHARS = 700;
const MAX_DAYS = 90;

export type AssistantChatQuery = {
  channelId?: string;
  projectId?: string;
  /** Messages by this teammate, and the direct messages shared with them. */
  personId?: string;
  query?: string;
  days?: number;
};

/**
 * Chat for one person's own assistant: the conversations they can open, their
 * direct messages included, and nothing else. Newest messages win when there
 * are too many; each conversation reads oldest first.
 */
export async function readChatForAssistant(
  userId: string,
  { channelId, projectId, personId, query, days }: AssistantChatQuery,
  timeZone: string
) {
  const since = new Date(Date.now() - Math.min(MAX_DAYS, Math.max(1, days ?? 7)) * 86_400_000);
  const rows = await db
    .select({
      channelId: chatChannels.id,
      kind: chatChannels.kind,
      channelName: chatChannels.name,
      projectTitle: projects.title,
      directWith: sql<string | null>`(
        select string_agg(person.name, ', ') from ${chatChannelMembers} as member
        join ${user} as person on person.id = member.user_id
        where member.channel_id = ${chatChannels.id} and person.id <> ${userId}
      )`,
      authorId: chatMessages.userId,
      author: user.name,
      content: chatMessages.content,
      createdAt: chatMessages.createdAt,
    })
    .from(chatMessages)
    .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .leftJoin(user, eq(user.id, chatMessages.userId))
    .where(
      and(
        channelAccessCondition(userId),
        isNull(chatMessages.deletedAt),
        eq(chatMessages.status, "sent"),
        gte(chatMessages.createdAt, since),
        channelId ? eq(chatChannels.id, channelId) : undefined,
        projectId ? eq(chatChannels.projectId, projectId) : undefined,
        personId
          ? or(
              eq(chatMessages.userId, personId),
              and(
                eq(chatChannels.kind, "direct"),
                sql`exists (
                  select 1 from ${chatChannelMembers}
                  where ${chatChannelMembers.channelId} = ${chatChannels.id}
                    and ${chatChannelMembers.userId} = ${personId}
                )`
              )
            )
          : undefined,
        query ? ilike(chatMessages.content, `%${query.replace(/[\\%_]/g, "\\$&")}%`) : undefined
      )
    )
    .orderBy(desc(chatMessages.id))
    .limit(MAX_MESSAGES + 1);

  const at = new Intl.DateTimeFormat("en-CA", {
    timeZone, dateStyle: "short", timeStyle: "short", hourCycle: "h23",
  });
  const conversations = new Map<string, { conversation: string; link: string; messages: object[] }>();
  for (const row of rows.slice(0, MAX_MESSAGES).reverse()) {
    if (!row.content?.trim()) continue;
    const entry = conversations.get(row.channelId) ?? {
      conversation:
        row.kind === "direct"
          ? `Direct message with ${row.directWith ?? "a former teammate"}`
          : row.projectTitle
            ? `${row.projectTitle} · #${row.channelName}`
            : `#${row.channelName}`,
      link: `/chat/${row.channelId}`,
      messages: [],
    };
    conversations.set(row.channelId, entry);
    entry.messages.push({
      from: row.authorId === userId ? "the current user" : (row.author ?? "A former teammate"),
      at: at.format(row.createdAt),
      text: row.content.trim().slice(0, MAX_CHARS),
    });
  }
  return {
    since: at.format(since),
    truncated: rows.length > MAX_MESSAGES,
    conversations: [...conversations.values()],
  };
}
