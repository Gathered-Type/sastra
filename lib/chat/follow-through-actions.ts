"use server";

import { z } from "zod";

import type { ActionResult } from "@/lib/actions/result";
import { requireUser } from "@/lib/auth/guards";
import { createTask } from "@/lib/tasks/actions";
import { addTaskForChatFollowThrough, closeChatFollowThrough } from "./follow-through";

const idSchema = z.uuid();

const GONE = {
  ok: false as const,
  error: { message: "This is no longer on your list. Refresh to see the latest." },
};

/** Answered or finished outside Sastra's view, or not worth keeping. */
export async function markChatItemDone(id: string): Promise<ActionResult> {
  const { user } = await requireUser();
  return (await closeChatFollowThrough(idSchema.parse(id), user.id)) ? { ok: true } : GONE;
}

/** Add the suggested task for yourself, in the conversation's project if it has one. */
export async function addTaskFromChat(id: string): Promise<ActionResult<{ taskId: string }>> {
  const { user } = await requireUser();
  const added = await addTaskForChatFollowThrough(idSchema.parse(id), user.id, async (item) => {
    const form = new FormData();
    form.set("title", item.title);
    form.set("assignedTo", user.id);
    if (item.projectId) form.set("projectId", item.projectId);
    if (item.dueDate) form.set("dueDate", item.dueDate);
    return (await createTask({}, form)).id ?? null;
  });
  if (added === "gone") return GONE;
  if (added === "failed") {
    return { ok: false, error: { message: "Couldn't add the task. Try again." } };
  }
  return { ok: true, data: added };
}
