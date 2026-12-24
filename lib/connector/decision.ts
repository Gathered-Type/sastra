import "server-only";

import { attachUpload, discardUpload, sendDirectMessage } from "./uploads";
import { cardTypes, chatPermission, validCard, validChatReview, type CardType } from "./review-proof";
import type { ConnectorRequestContext } from "./server";
import { and, eq, gt, isNotNull, isNull, notExists } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logActivity } from "@/lib/activity/log";
import { can } from "@/lib/auth/policy";
import { insertCustomLine } from "@/lib/budget/custom-line";
import { recordManualCorrespondence } from "@/lib/email/manual";
import { canSendAsCorrespondenceAddress, sendEmail } from "@/lib/gmail";
import { changeTaskAssignee, changeTaskFields, changeTaskStatus } from "@/lib/tasks/changes";
import { postAsUser } from "@/lib/chat/post";
import { db } from "@/lib/db";
import { connectorActions as actions, oauthConsent, projects, rightsItems, user as users } from "@/lib/db/schema";
import { createProjectInTransaction, createProjectSchema } from "@/lib/projects/create";
import { uniqueProjectSlug } from "@/lib/slug";
import { insertTaskRow } from "@/lib/tasks/create";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { checkConnectorAccess } from "./access";
import { withOperationOwner } from "@/lib/auth/operation-actor";
import { executeChange } from "./change-review";
import { hasScopes, isOperation, operations, type Operation } from "./operations";
import { reviewPath } from "./permissions";
import { getConnectorSettings } from "./settings";
import { applySetup } from "./project-setup";
import { prepareAction } from "./targets";

const changed = { error: "Access or the request changed. Refresh the page and check again." };

export async function executePrepared(operation: Operation, prepared: Awaited<ReturnType<typeof prepareAction>>,
  actor: { id: string; name: string; role?: string | null }, id: string) {
  const { args, taskSnapshot, previousDate, reviewedCurrency } = prepared;
  const approved = prepared.run;
  if (approved) return withOperationOwner(actor.id, () => executeChange(approved, id));
  if (operation === "project_setup" && prepared.setup) return applySetup(prepared.setup, actor, id);
  if (operation === "direct_message") return sendDirectMessage(id, args, actor);
  if (operation === "project_file") return attachUpload(id, args, actor);
  if (operation === "channel_message") {
    const result = await postAsUser(actor, { channelId: String(args.channelId), content: String(args.content), clientNonce: id });
    return result.id;
  }
  // MCP calls have no browser session. Use the verified owner and the same
  // services as Sastra. Never accept an actor ID from the assistant.
  if (operation === "create_project") {
    if (!can(actor, "project.edit")) throw new Error("Not available");
    const data = createProjectSchema.parse(args);
    const [slug, workspace] = await Promise.all([uniqueProjectSlug(data.title), getWorkspaceSettings()]);
    const project = await db.transaction(tx =>
      createProjectInTransaction(tx, { data, slug, workspace, actorId: actor.id }));
    revalidatePath("/projects");
    return project.id;
  }
  if (operation === "create_task") {
    if (!can(actor, "tasks.manage")) throw new Error("Not available");
    const { title, description, assigneeId, projectId, priority, dueDate } = operations.create_task.schema
      .omit({ project: true }).extend({ projectId: z.uuid().optional() }).parse(args);
    return insertTaskRow({
      title, description, projectId, priority, dueDate, assignedTo: assigneeId ?? actor.id,
    }, { actorId: actor.id, assignmentSource: "direct", activitySummary: `Created task "${title}"` });
  }
  if (operation === "update_task" || operation === "assign_task" || operation === "set_task_status") {
    if (!can(actor, "tasks.manage") || !taskSnapshot) throw new Error("Not available");
    const context = { user: actor, task: taskSnapshot };
    if (operation === "assign_task") {
      const { taskId, assigneeId } = operations.assign_task.schema.parse(args);
      await changeTaskAssignee({ user: actor, projectId: taskSnapshot.projectId, expected: taskSnapshot }, taskId, assigneeId);
      return taskId;
    }
    if (operation === "set_task_status") {
      const { taskId, status } = operations.set_task_status.schema.parse(args);
      await changeTaskStatus(context, taskId, status);
      return taskId;
    }
    const { taskId, ...fields } = operations.update_task.schema.parse(args);
    await changeTaskFields(context, taskId, fields);
    return taskId;
  }
  if (operation === "set_project_completion_date") {
    if (!can(actor, "project.edit") || previousDate === undefined) throw new Error("Not available");
    const { projectId, completionDate } = operations.set_project_completion_date.schema
      .omit({ project: true }).extend({ projectId: z.uuid() }).parse(args);
    const [project] = await db.update(projects).set({ proposedCompletionDate: completionDate, updatedAt: new Date() })
      .where(and(eq(projects.id, projectId),
        previousDate === null ? isNull(projects.proposedCompletionDate) : eq(projects.proposedCompletionDate, previousDate),
        notExists(db.select({ id: rightsItems.id }).from(rightsItems)
          .where(and(eq(rightsItems.projectId, projectId), isNotNull(rightsItems.completeByDate))))))
      .returning({ slug: projects.slug });
    if (!project) throw new Error("Completion deadline changed");
    revalidatePath(`/projects/${project.slug}/budget`);
    return projectId;
  }
  if (operation === "add_budget_line") {
    if (!can(actor, "budget.edit") || !reviewedCurrency) throw new Error("Not available");
    const { projectId, ...fields } = operations.add_budget_line.schema
      .omit({ project: true }).extend({ projectId: z.uuid() }).parse(args);
    const item = await insertCustomLine(actor.id, projectId, fields, reviewedCurrency);
    return item.id;
  }
  if (!can(actor, "correspondence.view")) throw new Error("Not available");
  if (operation === "log_correspondence") {
    const input = operations.log_correspondence.schema.omit({ project: true })
      .extend({ projectId: z.uuid().optional() }).parse(args);
    return recordManualCorrespondence(actor.id, input);
  }
  if (operation === "draft_email" && await canSendAsCorrespondenceAddress()) {
    const { threadKey, inReplyTo, references, ...input } = args;
    const { to, subject, body, ccEmails } = operations.draft_email.schema.parse(input);
    const sent = await sendEmail({ to: [to], cc: ccEmails ?? [], subject, bodyText: body,
      threadKey: typeof threadKey === "string" ? threadKey : null,
      inReplyTo: typeof inReplyTo === "string" ? inReplyTo : null,
      references: typeof references === "string" ? references : null, actingUserId: actor.id, idempotencyKey: id });
    return sent.messageId;
  }
  throw new Error("Not available");
}

type Reviewer = { source: "sastra"; userId: string }
  | { source: "chat"; context: ConnectorRequestContext; reviewRef: string; title: string }
  | { source: "card" | "dialog"; context: ConnectorRequestContext; proof: string; operation: CardType };

export async function decideRequest(id: string, decision: "approve" | "decline", reviewer: Reviewer) {
  const userId = reviewer.source === "sastra" ? reviewer.userId : reviewer.context.userId;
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
    !hasScopes(access.permissions, operation, request.input)) return changed;
  if ((reviewer.source === "card" || reviewer.source === "dialog") && (operation !== reviewer.operation || clientId !== reviewer.context.clientId ||
    !access.permissions.includes(cardTypes[reviewer.operation].inline) || !validCard(reviewer.context, request, reviewer.proof, reviewer.source))) return changed;
  if (reviewer.source === "chat") {
    const permission = chatPermission(operation);
    if (!permission || !access.permissions.includes(permission) || clientId !== reviewer.context.clientId ||
      reviewer.title !== request.input.title || !validChatReview(reviewer.context, request, reviewer.reviewRef)) return changed;
  }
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
      resultId = await executePrepared(operation, prepared, user, id);
      status = "applied";
    } catch {
      status = "failed";
    }
    await db.update(actions).set({ status, resultId }).where(eq(actions.id, id));
  }
  if ((operation === "project_file" || request.input.attachment) && status !== "applied") await discardUpload(id).catch(() => {});
  await logActivity({ actorId: user.id, entityType: "connector_action", entityId: id, action: status,
    summary: operations[operation].title, data: { clientId, source: reviewer.source } });
  revalidatePath(reviewPath);
  return { error: status === "failed" ? "Could not confirm this action. Check the destination before requesting it again." : null };
}
