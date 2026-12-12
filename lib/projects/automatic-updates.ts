import "server-only";

import { revalidatePath } from "next/cache";

import { logActivity } from "@/lib/activity/log";
import { db } from "@/lib/db";
import { projectUpdates } from "@/lib/db/schema";
import { logger } from "@/lib/logger";

/**
 * Post a factual project status update on behalf of the person whose action
 * caused it (for example sending a funding proposal). Callers must already
 * have checked that person's permission for the action itself. Best effort:
 * a failed update never undoes the action that triggered it.
 */
export async function postAutomaticProjectUpdate(input: {
  projectId: string;
  projectSlug: string | null;
  userId: string;
  body: string;
}): Promise<string | null> {
  try {
    const [row] = await db
      .insert(projectUpdates)
      .values({ projectId: input.projectId, userId: input.userId, body: input.body })
      .returning({ id: projectUpdates.id });
    await logActivity({
      actorId: input.userId,
      projectId: input.projectId,
      entityType: "status_update",
      entityId: row?.id ?? null,
      action: "post",
      summary: "Posted a project status update",
    });
    if (input.projectSlug) revalidatePath(`/projects/${input.projectSlug}`);
    revalidatePath("/dashboard");
    return row?.id ?? null;
  } catch (error) {
    logger.error("automatic project update failed", error);
    return null;
  }
}
