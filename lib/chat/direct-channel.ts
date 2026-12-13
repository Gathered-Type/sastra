import "server-only";

import { and, eq } from "drizzle-orm";
import type { db } from "@/lib/db";
import { chatChannelMembers, chatChannels, user } from "@/lib/db/schema";
import { directConversationKey } from "./direct";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Reuse the same one-to-one conversation for browser and approved connector sends.
export async function resolveDirectChannel(tx: Transaction, actorId: string, recipientId: string,
  expected?: { name: string; email: string }) {
  if (recipientId === actorId) {
    throw new Error("Choose another teammate.");
  }

  const [recipient] = await tx
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(
      and(
        eq(user.id, recipientId),
        eq(user.isActive, true),
        eq(user.isBot, false)
      )
    )
    .limit(1).for("share");
  if (expected && (recipient?.name !== expected.name || recipient.email !== expected.email)) {
    throw new Error("The recipient changed.");
  }
  if (!recipient) throw new Error("That teammate is not available.");

  const directKey = directConversationKey(actorId, recipientId);
  await tx.insert(chatChannels).values({ name: "Direct message", kind: "direct", directKey })
    .onConflictDoNothing({ target: chatChannels.directKey });
  const [channel] = await tx.select({ id: chatChannels.id, kind: chatChannels.kind }).from(chatChannels)
    .where(eq(chatChannels.directKey, directKey)).for("update");
  if (channel?.kind !== "direct") throw new Error("Could not open the conversation.");

  await tx
    .insert(chatChannelMembers)
    .values([
      { channelId: channel.id, userId: actorId },
      { channelId: channel.id, userId: recipientId },
    ])
    .onConflictDoNothing({
      target: [chatChannelMembers.channelId, chatChannelMembers.userId],
    });
  const members = await tx.select({ id: chatChannelMembers.userId }).from(chatChannelMembers)
    .where(eq(chatChannelMembers.channelId, channel.id)).for("share");
  if (members.length !== 2 ||
    members.some(member => member.id !== actorId && member.id !== recipientId)) {
    throw new Error("This conversation is unavailable.");
  }
  return channel.id;
}
