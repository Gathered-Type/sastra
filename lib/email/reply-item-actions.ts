"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { ActionResult } from "@/lib/actions/result";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { emailThreadProjects, projects } from "@/lib/db/schema";
import {
  dismissReplyItem,
  markReplyItemDone,
  reassignReplyItem,
  snoozeReplyItem,
} from "./reply-items";

const idSchema = z.string().uuid();
const snoozeSchema = z.object({
  id: idSchema,
  businessDays: z.number().int().refine((value) => [1, 3, 5].includes(value)),
});
const dismissSchema = z.object({
  id: idSchema,
  reason: z.string().max(300).nullable().optional(),
});
const reassignSchema = z.object({ id: idSchema, ownerUserId: z.string().min(1) });

const GONE = {
  ok: false as const,
  error: { message: "This reply was already settled. Refresh to see the latest." },
};

async function revalidateThread(threadId: string) {
  revalidatePath(`/correspondence/${threadId}`);
  revalidatePath("/tasks");
  const linked = await db
    .select({ slug: projects.slug })
    .from(emailThreadProjects)
    .innerJoin(projects, eq(projects.id, emailThreadProjects.projectId))
    .where(eq(emailThreadProjects.threadId, threadId));
  for (const project of linked) revalidatePath(`/projects/${project.slug}`);
}

/** The reply was sent some other way, or the work is finished. */
export async function markReplyDone(id: string): Promise<ActionResult> {
  const { user } = await requireRole("manager");
  const row = await markReplyItemDone(idSchema.parse(id), user.id);
  if (!row) return GONE;
  await revalidateThread(row.threadId);
  return { ok: true };
}

/** Not a real reply owed. The reason is kept with the item. */
export async function dismissReply(input: {
  id: string;
  reason?: string | null;
}): Promise<ActionResult> {
  const { user } = await requireRole("manager");
  const parsed = dismissSchema.parse(input);
  const row = await dismissReplyItem(parsed.id, user.id, parsed.reason ?? null);
  if (!row) return GONE;
  await revalidateThread(row.threadId);
  return { ok: true };
}

export async function snoozeReply(input: {
  id: string;
  businessDays: number;
}): Promise<ActionResult<{ until: string }>> {
  await requireRole("manager");
  const parsed = snoozeSchema.parse(input);
  const row = await snoozeReplyItem(parsed.id, parsed.businessDays);
  if (!row) return GONE;
  await revalidateThread(row.threadId);
  return { ok: true, data: { until: row.until.toISOString() } };
}

export async function assignReplyOwner(input: {
  id: string;
  ownerUserId: string;
}): Promise<ActionResult> {
  await requireRole("manager");
  const parsed = reassignSchema.parse(input);
  try {
    const row = await reassignReplyItem(parsed.id, parsed.ownerUserId);
    if (!row) return GONE;
    await revalidateThread(row.threadId);
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: {
        message:
          error instanceof Error ? error.message : "Couldn't change the owner. Try again.",
      },
    };
  }
}
