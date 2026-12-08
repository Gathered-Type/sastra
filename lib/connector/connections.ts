import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  oauthAccessToken,
  oauthClient,
  oauthConsent,
  oauthRefreshToken,
  user,
} from "@/lib/db/schema";
import { redirectHost } from "./config";

export type AssistantConnection = {
  /** The teammate's approval record. Removing it disconnects the assistant. */
  id: string;
  assistantName: string | null;
  hosts: string[];
  teammateName: string;
  connectedAt: string;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function hostsOf(redirectUris: string[]): string[] {
  return [
    ...new Set(
      redirectUris
        .map((uri) => redirectHost(uri))
        .filter((host): host is string => host !== null)
    ),
  ];
}

/** Assistants that teammates have approved, newest first. */
export async function listAssistantConnections(): Promise<AssistantConnection[]> {
  const rows = await db
    .select({
      id: oauthConsent.id,
      assistantName: oauthClient.name,
      redirectUris: oauthClient.redirectUris,
      teammateName: user.name,
      connectedAt: oauthConsent.createdAt,
    })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .innerJoin(user, eq(user.id, oauthConsent.userId))
    .orderBy(desc(oauthConsent.createdAt))
    .limit(200);
  return rows.map((row) => ({
    id: row.id,
    assistantName: row.assistantName?.replace(/\s+/g, " ").trim().slice(0, 80) || null,
    hosts: hostsOf(row.redirectUris),
    teammateName: row.teammateName,
    connectedAt: row.connectedAt.toISOString(),
  }));
}

/**
 * Remove one teammate's approval and every token issued under it. The
 * connector checks the approval on each request, so access ends at once even
 * though an already-issued access token has not expired yet.
 */
async function revokeGrant(tx: Tx, grant: { clientId: string; userId: string }) {
  await tx
    .delete(oauthAccessToken)
    .where(
      and(
        eq(oauthAccessToken.clientId, grant.clientId),
        eq(oauthAccessToken.userId, grant.userId)
      )
    );
  await tx
    .delete(oauthRefreshToken)
    .where(
      and(
        eq(oauthRefreshToken.clientId, grant.clientId),
        eq(oauthRefreshToken.userId, grant.userId)
      )
    );
  await tx
    .delete(oauthConsent)
    .where(
      and(eq(oauthConsent.clientId, grant.clientId), eq(oauthConsent.userId, grant.userId))
    );
}

/** Returns false when the approval no longer exists. */
export async function revokeConnection(consentId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [consent] = await tx
      .select({ clientId: oauthConsent.clientId, userId: oauthConsent.userId })
      .from(oauthConsent)
      .where(eq(oauthConsent.id, consentId))
      .limit(1);
    if (!consent?.userId) return false;
    await revokeGrant(tx, { clientId: consent.clientId, userId: consent.userId });
    return true;
  });
}

/**
 * Disconnect every assistant that returns to a host an admin just removed, so
 * taking a host off the allowed list also ends access already given to it.
 */
export async function revokeConnectionsForHost(tx: Tx, host: string): Promise<number> {
  const clients = await tx
    .select({ clientId: oauthClient.clientId, redirectUris: oauthClient.redirectUris })
    .from(oauthClient);
  const clientIds = clients
    .filter((client) => hostsOf(client.redirectUris).includes(host))
    .map((client) => client.clientId);
  if (!clientIds.length) return 0;
  const grants = await tx
    .select({ clientId: oauthConsent.clientId, userId: oauthConsent.userId })
    .from(oauthConsent)
    .where(inArray(oauthConsent.clientId, clientIds));
  for (const grant of grants) {
    if (grant.userId) await revokeGrant(tx, { clientId: grant.clientId, userId: grant.userId });
  }
  return grants.length;
}
