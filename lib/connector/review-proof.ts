import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { connectorActions as actions } from "@/lib/db/schema";
import { RequestError } from "./operations";
import type { ConnectorRequestContext } from "./server";

export const cardTypes = {
  channel_message: { permission: "chat", inline: "inlineChat", domain: "sastra:channel-review:v1",
    tool: "submit_channel_review", metadata: "sastraChannelReview" },
  project_file: { permission: "uploads", inline: "inlineUploads", domain: "sastra:file-review:v1",
    tool: "submit_file_review", metadata: "sastraFileReview" },
  direct_message: { permission: "direct", inline: "inlineDirect", domain: "sastra:direct-review:v1",
    tool: "submit_direct_review", metadata: "sastraDirectReview" },
} as const;
export type CardType = keyof typeof cardTypes;

type Request = typeof actions.$inferSelect;

// Only enabled for hosts the owner trusts to isolate component metadata from
// the model. The signature binds the card to one immutable request and grant.
// It prevents substitution or replay across requests, not a dishonest host.
function signature(context: ConnectorRequestContext, row: Request, until: number) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new RequestError("Review this request in Sastra.");
  return createHmac("sha256", secret).update(JSON.stringify([
    cardTypes[row.operation as CardType].domain, context.userId, context.clientId, row.consentId,
    row.revision, row.id, row.fingerprint, row.expiresAt.getTime(), until,
  ])).digest("base64url");
}

function canReview(context: ConnectorRequestContext, row: Request) {
  if (!Object.hasOwn(cardTypes, row.operation)) return false;
  const card = cardTypes[row.operation as CardType];
  return context.permissions.includes(card.permission) && context.permissions.includes(card.inline) &&
    row.status === "pending" &&
    row.consentId === context.consentId && row.revision === context.revision &&
    row.expiresAt.getTime() > Date.now();
}

export function validCard(context: ConnectorRequestContext, row: Request, proof: string) {
  const until = Number(proof.split(".")[0]);
  if (!canReview(context, row) || !Number.isSafeInteger(until) || until <= Date.now() ||
    until > row.expiresAt.getTime()) return false;
  const expected = Buffer.from(until + "." + signature(context, row, until));
  const actual = Buffer.from(proof);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function reviewCard(context: ConnectorRequestContext, requestId: string, operation: CardType) {
  const [row] = await db.select().from(actions).where(and(eq(actions.consentId, context.consentId),
    eq(actions.id, requestId), eq(actions.operation, operation)));
  if (!row) throw new RequestError("Request not found.");
  if (!canReview(context, row)) return null;
  const until = Math.min(row.expiresAt.getTime(), Date.now() + 15 * 60_000);
  return { requestId, preview: row.preview, until, proof: until + "." + signature(context, row, until) };
}
