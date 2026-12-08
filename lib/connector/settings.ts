import "server-only";

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { workspaceSettings } from "@/lib/db/schema";
import { CONNECTOR_MODULE, connectorResourceUrl } from "./config";

export type ConnectorSettings = {
  /** The admin turned the module on and the deployment has a usable URL. */
  enabled: boolean;
  /** Public MCP endpoint, or null when this deployment cannot offer one. */
  resource: string | null;
  allowedHosts: string[];
  /** Workspace timezone, for the "as of" date on every answer. */
  timezone: string;
  /** Sponsorship records are returned only while that module is on. */
  sponsorshipsEnabled: boolean;
};

/**
 * Read fresh on every call: the connector is an external access boundary, so a
 * disabled module or a removed host must take effect on the next request.
 */
export async function getConnectorSettings(): Promise<ConnectorSettings> {
  const resource = connectorResourceUrl();
  const [row] = await db
    .select({
      enabledModules: workspaceSettings.enabledModules,
      allowedHosts: workspaceSettings.assistantConnectorHosts,
      timezone: workspaceSettings.timezone,
    })
    .from(workspaceSettings)
    .where(eq(workspaceSettings.id, "workspace"))
    .limit(1);
  return {
    enabled:
      resource !== null &&
      (row?.enabledModules ?? []).includes(CONNECTOR_MODULE),
    resource,
    allowedHosts: row?.allowedHosts ?? [],
    timezone: row?.timezone ?? "UTC",
    sponsorshipsEnabled: (row?.enabledModules ?? []).includes("sponsorships"),
  };
}

export async function isConnectorEnabled(): Promise<boolean> {
  return (await getConnectorSettings()).enabled;
}
