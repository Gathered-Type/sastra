import "server-only";

import { effectivePermissions } from "./permissions";

import { sql, and, desc, eq, gt, lte, ne, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { connectorActions as actions, connectorGrants as grants, oauthClient, oauthConsent } from "@/lib/db/schema";
import { redirectHost } from "./config";
import { isOperation, operations } from "./operations";
import { actionStatus } from "./requests";

export async function ownConnectorSettings(userId: string) {
  const connections = await db.select({ id: oauthConsent.id, name: oauthClient.name, redirects: oauthClient.redirectUris,
    permissions: grants.permissions, revision: grants.revision, connected: oauthConsent.createdAt })
    .from(oauthConsent).innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .leftJoin(grants, eq(grants.consentId, oauthConsent.id))
    .where(eq(oauthConsent.userId, userId)).orderBy(desc(oauthConsent.createdAt));
  const own = eq(oauthConsent.userId, userId);
  const select = () => db.select({ id: actions.id, consentId: actions.consentId, operation: actions.operation,
    preview: actions.preview, status: actions.status, expiresAt: actions.expiresAt, createdAt: actions.createdAt,
    hasAttachment: sql<boolean>`${actions.input} -> 'attachment' is not null`,
    channelId: sql<string | null>`${actions.input}->>'channelId'` }).from(actions).innerJoin(oauthConsent, eq(oauthConsent.id, actions.consentId));
  const pending = await select().where(and(own, eq(actions.status, "pending"), gt(actions.expiresAt, new Date())))
    .orderBy(desc(actions.createdAt));
  const recent = await select().where(and(own, or(ne(actions.status, "pending"), lte(actions.expiresAt, new Date()))))
    .orderBy(desc(sql`coalesce(${actions.decidedAt}, ${actions.expiresAt})`)).limit(10);
  return {
    connections: connections.map(row => ({
      id: row.id, name: row.name?.trim().slice(0, 80) || "Unnamed assistant",
      hosts: [...new Set(row.redirects.map(redirectHost).filter(Boolean))].join(", "),
      connected: row.connected.toISOString(), permissions: effectivePermissions(row.permissions ?? []), revision: row.revision,
    })),
    requests: [...pending, ...recent].map(row => ({
      id: row.id, consentId: row.consentId, title: isOperation(row.operation) ? operations[row.operation].title : "Unknown request",
      upload: row.operation === "project_file" || row.hasAttachment,
      sends: row.operation === "direct_message" || row.operation === "channel_message" || row.operation === "draft_email" || row.operation === "send_invoice",
      status: actionStatus(row), preview: row.preview, created: row.createdAt.toISOString(), expires: row.expiresAt.toISOString(),
      channelId: row.operation === "channel_message" ? row.channelId : null,
    })),
  };
}

export type OwnSettings = Awaited<ReturnType<typeof ownConnectorSettings>>;
