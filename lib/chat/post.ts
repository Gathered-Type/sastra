import "server-only";

import { and, eq, ne } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { db } from "@/lib/db";
import { chatChannelMembers, chatChannels, chatMessages } from "@/lib/db/schema";
import { requireChannelAccess } from "./access";
import { isMemberScopedChannel } from "./channel-members";
import { notifyMentions } from "@/lib/mentions/notify";
import {
  listAllMentionTargets,
  listMentionTargetsByIds,
  listProjectMentionTargets,
} from "@/lib/mentions/roster";
import { handleStandupAnswer } from "@/lib/standup/engine";
import { notify } from "@/lib/notifications";

/** Direct messages all share the stored name "Direct message"; "#Direct message" reads like a channel. */
const DIRECT_MESSAGE_CONTEXT = "a direct message";

/**
 * @mention detection → notify tagged users (excluding the author). Suggestions
 * and matching are scoped to the channel's team: a project channel taps its
 * members + managers; a team channel, everyone active.
 */
async function handleMentions(
  channelId: string,
  messageId: string,
  content: string | undefined,
  authorId: string,
  authorName: string
) {
  if (!content || !content.includes("@")) return [] as string[];
  const [channel] = await db
    .select({
      projectId: chatChannels.projectId,
      kind: chatChannels.kind,
      name: chatChannels.name,
    })
    .from(chatChannels)
    .where(eq(chatChannels.id, channelId))
    .limit(1);
  if (!channel) return [] as string[];
  const members = channel.projectId
    ? await listProjectMentionTargets(channel.projectId)
    : isMemberScopedChannel(channel.kind)
      ? await db
          .select({ userId: chatChannelMembers.userId })
          .from(chatChannelMembers)
          .where(eq(chatChannelMembers.channelId, channelId))
          .then((rows) =>
            listMentionTargetsByIds(rows.map((row) => row.userId))
          )
      : await listAllMentionTargets();
  return notifyMentions({
    content,
    members,
    actorId: authorId,
    actorName: authorName,
    link: `/chat/${channelId}`,
    data: { channelId, messageId },
    channelMentions: channel.kind !== "direct" && channel.kind !== "standup",
    context: channel.kind === "direct" ? DIRECT_MESSAGE_CONTEXT : `#${channel.name}`,
  });
}

async function notifyDirectRecipient(
  channelId: string,
  messageId: string,
  actorId: string,
  actorName: string,
  content: string | undefined,
  alreadyNotified: string[]
) {
  const [recipient] = await db
    .select({ userId: chatChannelMembers.userId })
    .from(chatChannelMembers)
    .innerJoin(chatChannels, eq(chatChannels.id, chatChannelMembers.channelId))
    .where(
      and(
        eq(chatChannelMembers.channelId, channelId),
        eq(chatChannels.kind, "direct"),
        ne(chatChannelMembers.userId, actorId)
      )
    )
    .limit(1);
  if (!recipient || alreadyNotified.includes(recipient.userId)) return;

  await notifyDirectDelivery(recipient.userId, channelId, messageId, actorId, actorName, content);
}

export async function notifyDirectDelivery(recipientId: string, channelId: string, messageId: string,
  actorId: string, actorName: string, content?: string, mentioned = false) {
  try {
    await notify({
      userId: recipientId,
      type: mentioned ? "mention" : "direct_message",
      title: mentioned ? `${actorName} mentioned you in ${DIRECT_MESSAGE_CONTEXT}` : `${actorName} sent you a direct message`,
      body: content?.trim().slice(0, 160) || "Shared an attachment",
      link: `/chat/${channelId}`,
      data: { channelId, messageId, sentBy: actorId, ...(mentioned ? { mentionedBy: actorId } : {}) },
      email: false,
    });
  } catch (error) {
    console.error("Direct-message notification failed:", error);
  }
}

export type MessageInput = {
  channelId: string;
  content?: string;
  status?: "sent" | "uploading";
  clientNonce?: string;
  replyToId?: string;
};

// The caller must authenticate the author. Never expose this as a server action.
export async function postAsUser(actor: { id: string; name: string }, input: MessageInput) {
  await requireChannelAccess(input.channelId, actor.id);
  const replyToId = z.string().uuid().optional().parse(input.replyToId);
  if (replyToId) {
    // A reply can only quote a live message in this conversation, even when
    // the caller can also read the conversation the supplied id belongs to.
    const [original] = await db
      .select({ channelId: chatMessages.channelId, deletedAt: chatMessages.deletedAt })
      .from(chatMessages)
      .where(eq(chatMessages.id, replyToId))
      .limit(1);
    if (!original || original.channelId !== input.channelId || original.deletedAt !== null) {
      throw new Error("The message you are replying to is no longer available. Cancel the reply to send a new message.");
    }
  }
  const id = uuidv7();
  await db.insert(chatMessages).values({
    id,
    channelId: input.channelId,
    userId: actor.id,
    content: input.content?.trim() || null,
    status: input.status ?? "sent",
    clientNonce: input.clientNonce,
    replyToId,
  });
  const mentionedIds = await handleMentions(
    input.channelId,
    id,
    input.content,
    actor.id,
    actor.name
  );
  await notifyDirectRecipient(
    input.channelId,
    id,
    actor.id,
    actor.name,
    input.content,
    mentionedIds
  );
  // If this is a reply in the user's standup channel, advance the standup.
  if (input.content?.trim()) {
    await handleStandupAnswer(input.channelId, actor.id, input.content.trim());
  }
  return { id };
}
