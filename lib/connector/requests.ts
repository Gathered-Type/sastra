import "server-only";

import { isDeepStrictEqual } from "node:util";
import { and, count, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { connectorActions as actions, connectorGrants as grants, oauthConsent, projects, user } from "@/lib/db/schema";
import { insertTaskInTransaction, revalidateForTask } from "@/lib/tasks/create";
import { logActivity } from "@/lib/activity/log";
import { canUseConnector, connectorResourceUrl } from "./config";
import { hasScopes, isOperation, operations, parseOperation, RequestError, type Operation } from "./operations";
import { chatReview } from "./review-proof";
import { effectivePermissions, reviewPath } from "./permissions";
import type { ConnectorRequestContext } from "./server";
import { stageUpload } from "./uploads";
import { prepareAction } from "./targets";

type Receipt = typeof actions.$inferSelect;
export function actionStatus(action: Pick<Receipt, "status" | "expiresAt">) {
  return action.status === "pending" && action.expiresAt <= new Date() ? "expired" : action.status;
}

async function receipt(context: ConnectorRequestContext, action: Receipt) {
  const status = actionStatus(action);
  let project: string | undefined;
  if (status === "applied" && (action.operation === "create_project" || action.operation === "copy_project" || action.operation === "project_plan") && action.resultId && context.permissions.includes("projects")) {
    const [created] = await db.select({ slug: projects.slug }).from(projects).where(eq(projects.id, action.resultId));
    project = created?.slug;
  }
  return {
    requestId: action.id, status, resultId: action.resultId,
    ...(project ? { project } : {}),
    ...(action.operation === "project_setup" && status === "applied" && context.permissions.includes("setup") ? {
      project: action.input.project, agreementFileId: action.input.attachment ? action.id : action.input.existingProjectFileId,
      instructions: "Call get_project_setup to verify the saved terms, budget and tasks before proposing anything else.",
    } : {}),
    ...(action.operation === "project_file" && status === "applied" && action.resultId ? {
      fileLocation: new URL("/api/files/" + action.resultId + "/download", connectorResourceUrl()!).href,
    } : {}),
    ...(status === "pending" ? {
      ...chatReview(context, action),
      reviewUrl: new URL(reviewPath + "#request-" + action.id, connectorResourceUrl()!).href,
      expiresAt: action.expiresAt.toISOString(),
    } : {}),
  };
}

export async function requestStatus(context: ConnectorRequestContext, id: string) {
  const [row] = await db.select()
    .from(actions).where(and(eq(actions.consentId, context.consentId), eq(actions.id, id)));
  // Preserve the delivery status of a channel post after posting access is removed.
  if (!row || !isOperation(row.operation) || (row.operation !== "channel_message" &&
    !hasScopes(context.permissions, row.operation, row.input))) {
    throw new RequestError("Request not found.");
  }
  return receipt(context, row);
}

// Resume a native setup dialog without fetching the single-use upload URL
// a second time. The proof still authenticates the original immutable request.
export async function resumeSetup(context: ConnectorRequestContext, key: string) {
  const [row] = await db.select().from(actions).where(and(eq(actions.consentId, context.consentId),
    eq(actions.operation, "project_setup"), eq(actions.requestKey, key)));
  if (!row || !hasScopes(context.permissions, "project_setup", row.input)) throw new RequestError("Reopen the original setup.");
  return receipt(context, row);
}

export async function submitRequest(context: ConnectorRequestContext, operation: Operation,
  requestKey: string, raw: unknown, automatic = false, upload?: Buffer) {
  const input = parseOperation(operation, raw);
  const metadata = "attachment" in input ? input.attachment : operation === "project_file" ? input : undefined;
  if (Boolean(metadata) !== Boolean(upload)) throw new RequestError("A file is required.");
  if ("existingProjectFileId" in input && input.existingProjectFileId && !context.permissions.includes("files")) {
    throw new RequestError("Enable Files and knowledge to link an existing project file.");
  }
  const scope = automatic ? "personal" : operations[operation].permission;
  if (automatic && (operation !== "create_task" || "project" in input || "assigneeId" in input)) {
    throw new RequestError("Only new personal tasks can skip review.");
  }
  const { userId, consentId } = context;
  if (!context.permissions.includes(scope) || (!automatic && !hasScopes(context.permissions, operation, input))) {
    throw new RequestError("Check the required permission groups. Sending invoices needs finance and email. Copying a budget needs projects and finance.");
  }
  // An already applied setup may now match duplicate checks for a file,
  // obligation or payment. Return its original receipt on an exact retry.
  if (["project_setup", "wiki_change", "project_plan", "work_change", "finance_change", "communication_change", "copy_project", "send_invoice"].includes(operation)) {
    const [prior] = await db.select().from(actions).where(and(eq(actions.consentId, consentId), eq(actions.requestKey, requestKey)));
    if (prior) {
      if (prior.operation !== operation || !isDeepStrictEqual(input, prior.input)) {
        throw new RequestError("That request key was already used for different input.");
      }
      return receipt(context, prior);
    }
  }
  const { preview, fingerprint } = await prepareAction(operation, input, userId);
  const result = await db.transaction(async tx => {
    // Serialize retries, permission changes and the queue limit on one connection.
    const [grant] = await tx.select({ revision: grants.revision, permissions: grants.permissions,
      role: user.role, isActive: user.isActive, isBot: user.isBot })
      .from(grants).innerJoin(oauthConsent, eq(oauthConsent.id, grants.consentId))
      .innerJoin(user, eq(user.id, oauthConsent.userId))
      .where(and(eq(grants.consentId, consentId), eq(user.id, userId), eq(oauthConsent.clientId, context.clientId)))
      .for("update", { of: grants });
    const live = effectivePermissions(grant?.permissions ?? []);
    if (!grant || grant.revision !== context.revision || !live.includes(scope) ||
      (!automatic && !hasScopes(live, operation, input)) ||
      grant.isBot || !canUseConnector(grant)) throw new RequestError("Permission changed. Refresh the tools.");
    const [prior] = await tx.select().from(actions)
      .where(and(eq(actions.consentId, consentId), eq(actions.requestKey, requestKey)));
    if (prior) {
      if (prior.operation !== operation || !isDeepStrictEqual(input, prior.input)) {
        throw new RequestError("That request key was already used for different input.");
      }
      return { action: prior, created: false };
    }
    const now = new Date();
    const [pending] = await tx.select({ n: count() }).from(actions)
      .where(and(eq(actions.consentId, consentId), inArray(actions.status, ["pending", "uploading"]), gt(actions.expiresAt, now)));
    if (pending.n >= 25) throw new RequestError("Review pending requests in Sastra first.");
    let resultId: string | null = null;
    if (automatic) {
      const { title, description, priority, dueDate } = operations.create_task.schema.parse(input);
      const task = await insertTaskInTransaction(tx, { title, description, priority, dueDate,
        assignedTo: userId, dueDateIsManual: Boolean(dueDate) }, userId, "direct");
      resultId = task.id;
    }
    const [action] = await tx.insert(actions).values({
      consentId, requestKey, operation, input, preview, fingerprint, revision: grant.revision,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000), status: automatic ? "applied" : upload ? "uploading" : "pending",
      decidedAt: automatic ? now : null, resultId,
    }).returning();
    return { action, created: true };
  });
  if (result.created) {
    if (upload && metadata) result.action = await stageUpload(result.action.id, upload, metadata);
    await logActivity({ actorId: userId, entityType: "connector_action", entityId: result.action.id,
      action: result.action.status, summary: operations[operation].title, data: { clientId: context.clientId, automatic } });
    if (automatic) await revalidateForTask(null);
  }
  return receipt(context, result.action);
}
