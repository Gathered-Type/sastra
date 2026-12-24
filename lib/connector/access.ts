import "server-only";

import { effectivePermissions } from "./permissions";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectorGrants, oauthConsent, oauthClient, user } from "@/lib/db/schema";
import { canUseConnector } from "./config";

export type ConnectorAccess =
  | { ok: true; userId: string; consentId: string; connectedAt: string; permissions: string[]; revision: string | null }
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
    .select({ id: oauthConsent.id, connectedAt: oauthConsent.createdAt, permissions: connectorGrants.permissions, revision: connectorGrants.revision })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .leftJoin(connectorGrants, eq(connectorGrants.consentId, oauthConsent.id))
    .where(
      and(
        eq(oauthConsent.userId, input.userId),
        eq(oauthClient.disabled, false),
        eq(oauthConsent.clientId, input.clientId)
      )
    )
    .limit(1);
  if (!consent) return { ok: false, reason: "disconnected" };

  return { ok: true, userId: row.id, consentId: consent.id, connectedAt: consent.connectedAt.toISOString(), permissions: effectivePermissions(consent.permissions ?? []), revision: consent.revision };
}
