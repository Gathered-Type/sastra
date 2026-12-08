import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { oauthConsent, user } from "@/lib/db/schema";
import { canUseConnector } from "./config";

export type ConnectorAccess =
  | { ok: true; userId: string }
  | { ok: false; reason: "unknown_user" | "not_allowed" | "disconnected" };

/**
 * Re-checked on every request, after the access token itself was verified.
 *
 * A signed token stays valid until it expires, so the token alone cannot show
 * that access was removed. Reading the teammate and their approval here means a
 * deactivated account, a lowered role, or a disconnected assistant loses access
 * on the next call instead of when the token runs out.
 */
export async function checkConnectorAccess(input: {
  userId: string;
  clientId: string;
}): Promise<ConnectorAccess> {
  const [row] = await db
    .select({
      id: user.id,
      role: user.role,
      isActive: user.isActive,
      isBot: user.isBot,
    })
    .from(user)
    .where(eq(user.id, input.userId))
    .limit(1);
  if (!row) return { ok: false, reason: "unknown_user" };
  if (row.isBot || !canUseConnector(row)) return { ok: false, reason: "not_allowed" };

  const [consent] = await db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.userId, input.userId),
        eq(oauthConsent.clientId, input.clientId)
      )
    )
    .limit(1);
  if (!consent) return { ok: false, reason: "disconnected" };

  return { ok: true, userId: row.id };
}
