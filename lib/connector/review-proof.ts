import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { connectorActions as actions } from "@/lib/db/schema";
import { isOperation, operations, RequestError, type Operation } from "./operations";
import { permissionLabel, type Permission } from "./permissions";
import type { ConnectorRequestContext } from "./server";

function actionCard(operation: Operation, inline: Permission) {
  return { inline, domain: "sastra:" + operation + "-review:v1",
    tool: "submit_" + operation + "_review", metadata: "sastraActionReview" };
}

export const cardTypes = {
  wiki_change: actionCard("wiki_change", "inlineUploads"),
  project_plan: actionCard("project_plan", "inlineProjects"),
  work_change: actionCard("work_change", "inlineProjects"),
  finance_change: actionCard("finance_change", "inlineBudget"),
  communication_change: actionCard("communication_change", "inlineCorrespondence"),
  send_invoice: actionCard("send_invoice", "inlineEmail"),
  copy_project: actionCard("copy_project", "inlineProjects"),
  project_setup: actionCard("project_setup", "inlineSetup"),
  update_task: actionCard("update_task", "inlineTasks"),
  assign_task: actionCard("assign_task", "inlineTasks"),
  set_task_status: actionCard("set_task_status", "inlineTasks"),
  set_project_completion_date: actionCard("set_project_completion_date", "inlineProjects"),
  add_budget_line: actionCard("add_budget_line", "inlineBudget"),
  draft_email: actionCard("draft_email", "inlineEmail"),
  log_correspondence: actionCard("log_correspondence", "inlineCorrespondence"),
  create_project: { inline: "inlineProjects", domain: "sastra:new-project-review:v1",
    tool: "submit_project_creation_review", metadata: "sastraProjectCreationReview" },
  create_task: { inline: "inlineTasks", domain: "sastra:new-task-review:v1",
    tool: "submit_task_creation_review", metadata: "sastraTaskCreationReview" },
  channel_message: { inline: "inlineChat", domain: "sastra:channel-review:v1",
    tool: "submit_channel_review", metadata: "sastraChannelReview" },
  project_file: { inline: "inlineUploads", domain: "sastra:file-review:v1",
    tool: "submit_file_review", metadata: "sastraFileReview" },
  direct_message: { inline: "inlineDirect", domain: "sastra:direct-review:v1",
    tool: "submit_direct_review", metadata: "sastraDirectReview" },
} as const satisfies Record<Operation, ReturnType<typeof actionCard>>;
export type CardType = keyof typeof cardTypes;

export function reviewToolName(operation: Operation) {
  if (operation === "create_project") return "review_new_project";
  if (operation === "create_task") return "review_new_task";
  return "review_" + operation;
}

type Request = typeof actions.$inferSelect;

// Signatures bind one review surface, request and grant. The host still
// has to enforce the user interaction for that surface.
// Cards, native dialogs and typed decisions share the original request deadline.
// Keep verifying each signed deadline so earlier proofs still expire as issued.
function signature(context: ConnectorRequestContext, row: Request, until: number, domain: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new RequestError("Review this request in Sastra.");
  return createHmac("sha256", secret).update(JSON.stringify([
    domain, context.userId, context.clientId, row.consentId,
    row.revision, row.id, row.fingerprint, row.expiresAt.getTime(), until,
  ])).digest("base64url");
}

function canReview(context: ConnectorRequestContext, row: Request) {
  if (!isOperation(row.operation)) return false;
  const card = cardTypes[row.operation];
  return context.permissions.includes(operations[row.operation].permission) && context.permissions.includes(card.inline) &&
    row.status === "pending" &&
    row.consentId === context.consentId && row.revision === context.revision &&
    row.expiresAt.getTime() > Date.now();
}

function reviewDomain(operation: CardType, surface: "card" | "dialog") {
  return cardTypes[operation].domain + (surface === "dialog" ? ":dialog" : "");
}

export function validCard(context: ConnectorRequestContext, row: Request, proof: string, surface: "card" | "dialog") {
  return canReview(context, row) && validSignature(context, row, proof, reviewDomain(row.operation as CardType, surface));
}

function validSignature(context: ConnectorRequestContext, row: Request, proof: string, domain: string) {
  const until = Number(proof.split(".")[0]);
  if (!Number.isSafeInteger(until) || until <= Date.now() ||
    until > row.expiresAt.getTime()) return false;
  const expected = Buffer.from(until + "." + signature(context, row, until, domain));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function reviewCard(context: ConnectorRequestContext, requestId: string, operation: CardType, surface: "card" | "dialog") {
  const [row] = await db.select().from(actions).where(and(eq(actions.consentId, context.consentId),
    eq(actions.id, requestId), eq(actions.operation, operation)));
  if (!row) throw new RequestError("Request not found.");
  if (!canReview(context, row)) return null;
  const until = row.expiresAt.getTime();
  return { requestId, preview: row.preview, until, proof: until + "." + signature(context, row, until, reviewDomain(operation, surface)) };
}

// Visible to the assistant. This binds a reply to a particular preview and grant.
// Only the explicitly trusted assistant can attest to the user's reply.
const chatDomain = "sastra:chat-creation:v1";

export function chatPermission(operation: string) {
  if (operation === "create_project") return "chatProjectCreation";
  if (operation === "create_task") return "chatTaskCreation";
  return null;
}

function canRelay(context: ConnectorRequestContext, row: Request) {
  const permission = chatPermission(row.operation);
  return permission && context.permissions.includes(permission) &&
    row.consentId === context.consentId && row.revision === context.revision &&
    row.status === "pending" && row.expiresAt.getTime() > Date.now();
}

export function chatReview(context: ConnectorRequestContext, row: Request) {
  const operation = row.operation;
  if (!isOperation(operation)) return {};
  if (!context.permissions.includes(operations[operation].permission)) return {};
  const buttons = canReview(context, row);
  const relay = canRelay(context, row);
  const reviewTool = reviewToolName(operation);
  const buttonLabel = permissionLabel(cardTypes[operation].inline);
  const review = {
    reviewTool,
    reviewInstructions: buttons
      ? "Use the approval buttons. To reopen, call " + reviewTool + " with this requestId. If no buttons appear, offer reviewUrl."
      : relay ? "Use chatReview for a typed decision, or offer reviewUrl."
      : "Use reviewUrl or enable “" + buttonLabel + "” for this assistant and call " + reviewTool + " with this requestId.",
  };
  if (!relay) return { ...review, chatReviewAvailable: false };
  const until = row.expiresAt.getTime();
  return {
    ...review,
    chatReviewAvailable: true,
    chatReview: {
      operation,
      // Return only the proposed fields. Internal previews may contain teammate email addresses.
      proposed: operations[operation].schema.parse(row.input),
      reviewRef: until + "." + signature(context, row, until, chatDomain),
      validUntil: new Date(until).toISOString(),
      instructions: "Prefer approval buttons when available. For a typed decision, show this proposal and ask the user to approve or decline it. Wait for their explicit reply, then use submit_chat_decision for this request only.",
    },
  };
}

export function validChatReview(context: ConnectorRequestContext, row: Request, reviewRef: string) {
  return canRelay(context, row) && validSignature(context, row, reviewRef, chatDomain);
}
