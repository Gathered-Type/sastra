import "server-only";

import { attachUpload, discardUpload, sendDirectMessage } from "./uploads";
import { cardTypes, validCard, type CardType } from "./review-proof";
import type { ConnectorRequestContext } from "./server";
import { and, eq, gt } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logActivity } from "@/lib/activity/log";
import { asTeamRole, ROLE_RANK } from "@/lib/auth/policy";
import { postAsUser } from "@/lib/chat/post";
import { db } from "@/lib/db";
import { connectorActions as actions, oauthConsent, user as users } from "@/lib/db/schema";
import { checkConnectorAccess } from "./access";
import { isOperation, operations, type Operation } from "./operations";
import { reviewPath } from "./permissions";
import { getConnectorSettings } from "./settings";
import { prepareAction } from "./targets";

const changed = { error: "Access or the request changed. Refresh the page and check again." };

async function execute(operation: Operation, args: Record<string, unknown>,
  actor: { id: string; name: string; role?: string | null }, timezone: string, id: string) {
  if (operation === "direct_message") return sendDirectMessage(id, args, actor);
  if (operation === "project_file") return attachUpload(id, args, actor);
  if (operation === "channel_message") {
    const result = await postAsUser(actor, { channelId: String(args.channelId), content: String(args.content), clientNonce: id });
    return result.id;
  }
  const { getTool } = await import("@/lib/assistant/tools");
  const tool = getTool(operation);
  const role = asTeamRole(actor.role);
  if (!role || tool?.kind !== "write" || ROLE_RANK[role] < ROLE_RANK[tool.minRole]) throw new Error("Not available");
  const result = await tool.run({ userId: actor.id, role, timezone, actionIdempotencyKey: id }, args);
  if (!result.startsWith("{")) return null;
  const data = JSON.parse(result);
  if (data.error) throw new Error("Action failed");
  return String(data.taskId ?? data.messageId ?? data.threadId ?? data.budgetItemId ?? data.projectId ?? id);
}

type Reviewer = { source: "sastra"; userId: string }
  | { source: "card"; context: ConnectorRequestContext; proof: string; operation: CardType };

export async function decideRequest(id: string, decision: "approve" | "decline", reviewer: Reviewer) {
  const userId = reviewer.source === "card" ? reviewer.context.userId : reviewer.userId;
  const settings = await getConnectorSettings();
  if (!settings.enabled || !z.uuid().safeParse(id).success || (decision !== "approve" && decision !== "decline")) return changed;
  const [row] = await db.select({ request: actions, clientId: oauthConsent.clientId,
    user: { id: users.id, name: users.name, role: users.role } }).from(actions)
    .innerJoin(oauthConsent, eq(oauthConsent.id, actions.consentId))
    .innerJoin(users, eq(users.id, oauthConsent.userId))
    .where(and(eq(actions.id, id), eq(oauthConsent.userId, userId), eq(actions.status, "pending")));
  if (!row) return changed;
  const { request, clientId, user } = row;
  const operation = request.operation;
  if (!isOperation(operation)) return changed;
  const access = await checkConnectorAccess({ userId: user.id, clientId });
  if (!access.ok || access.consentId !== request.consentId || access.revision !== request.revision ||
    !access.permissions.includes(operations[operation].permission)) return changed;
  if (reviewer.source === "card" && (operation !== reviewer.operation || clientId !== reviewer.context.clientId ||
    !access.permissions.includes(cardTypes[reviewer.operation].inline) || !validCard(reviewer.context, request, reviewer.proof))) return changed;
  if (operation === "direct_message" && request.input.projectFileId && !access.permissions.includes("files")) return changed;
  const approve = decision === "approve";
  // Claim before any side effect. Even a crash after delivery cannot cause a retry.
  const [claimed] = await db.update(actions).set({ status: approve ? "processing" : "declined", decidedAt: new Date() })
    .where(and(eq(actions.id, id), eq(actions.revision, request.revision), eq(actions.status, "pending"), gt(actions.expiresAt, new Date())))
    .returning({ id: actions.id });
  if (!claimed) return changed;
  let status = "declined";
  if (approve) {
    let resultId: string | null = null;
    try {
      const prepared = await prepareAction(operation, request.input, user.id);
      if (prepared.fingerprint !== request.fingerprint) throw new Error("Target changed");
      resultId = await execute(operation, prepared.args, user, settings.timezone, id);
      status = "applied";
    } catch {
      status = "failed";
    }
    await db.update(actions).set({ status, resultId }).where(eq(actions.id, id));
  }
  if ((operation === "project_file" || (operation === "direct_message" && request.input.attachment)) && status !== "applied") await discardUpload(id).catch(() => {});
  await logActivity({ actorId: user.id, entityType: "connector_action", entityId: id, action: status,
    summary: operations[operation].title, data: { clientId, source: reviewer.source } });
  revalidatePath(reviewPath);
  return { error: status === "failed" ? "Could not confirm this action. Check the destination before requesting it again." : null };
}
