import "server-only";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { emailMessages, emailThreads } from "@/lib/db/schema";
import { getCaptureMailbox } from "@/lib/gmail";

const logSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  holderId: z.string().uuid().nullable().optional(),
  from: z.string().max(320).optional(),
  subject: z.string().min(1).max(500),
  body: z.string().max(20000).optional(),
  direction: z.enum(["inbound", "outbound"]).default("inbound"),
});

export type ManualCorrespondence = z.infer<typeof logSchema>;

/**
 * Manually record a piece of correspondence that happened outside the capture
 * mailbox (paste it in). Creates a synthetic thread + one message. Returns the
 * new threadId.
 */
export async function recordManualCorrespondence(
  actorId: string, input: ManualCorrespondence
): Promise<string> {
  const data = logSchema.parse(input);
  const now = new Date();
  const synthetic = `manual:${randomUUID()}`;

  const [thread] = await db
    .insert(emailThreads)
    .values({
      gmailThreadId: synthetic,
      mailbox: (await getCaptureMailbox()) ?? "manual",
      subject: data.subject,
      status: "open",
      lastMessageAt: now,
      lastDirection: data.direction,
      ownerUserId: actorId,
      projectId: data.projectId ?? null,
      holderId: data.holderId ?? null,
      linkedManually: !!data.projectId,
    })
    .returning({ id: emailThreads.id });

  await db.insert(emailMessages).values({
    threadId: thread.id,
    gmailMessageId: synthetic,
    direction: data.direction,
    fromAddr: data.from ?? null,
    subject: data.subject,
    bodyText: data.body ?? null,
    snippet: (data.body ?? "").slice(0, 200) || null,
    attributedUserId: actorId,
    sentAt: now,
  });

  revalidatePath("/correspondence", "layout");
  return thread.id;
}
