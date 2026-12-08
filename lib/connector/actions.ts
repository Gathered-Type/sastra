"use server";

import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { requireRole } from "@/lib/auth/guards";
import { logActivity } from "@/lib/activity/log";
import { db } from "@/lib/db";
import { workspaceSettings } from "@/lib/db/schema";
import { requireWorkspaceModule } from "@/lib/workspace/module-guard";
import { CONNECTOR_MODULE, normalizeConnectorHost } from "./config";
import { revokeConnection, revokeConnectionsForHost } from "./connections";

const SETTINGS_PATH = "/settings/assistant-connector";
const MAX_HOSTS = 20;

type HostResult = { error?: string; hosts?: string[] };

/** Allow assistants that return to this host. Admin only. */
export async function addAssistantConnectorHost(input: { host: string }): Promise<HostResult> {
  const { user } = await requireRole("admin");
  const settings = await requireWorkspaceModule(CONNECTOR_MODULE);
  const parsed = z.object({ host: z.string().max(300) }).safeParse(input);
  const host = parsed.success ? normalizeConnectorHost(parsed.data.host) : null;
  if (!host) {
    return { error: "Enter a website address like chatgpt.com." };
  }
  if (settings.assistantConnectorHosts.includes(host)) {
    return { hosts: settings.assistantConnectorHosts };
  }
  if (settings.assistantConnectorHosts.length >= MAX_HOSTS) {
    return { error: `You can allow up to ${MAX_HOSTS} addresses. Remove one first.` };
  }
  const [row] = await db
    .update(workspaceSettings)
    .set({
      assistantConnectorHosts: sql`array(select distinct unnest(array_append(${workspaceSettings.assistantConnectorHosts}, ${host}::text)) order by 1)`,
      updatedBy: user.id,
      updatedAt: new Date(),
    })
    .where(eq(workspaceSettings.id, "workspace"))
    .returning({ hosts: workspaceSettings.assistantConnectorHosts });
  await logActivity({
    actorId: user.id,
    entityType: "workspace_settings",
    entityId: "workspace",
    action: "update",
    summary: `Allowed AI assistants from ${host}`,
  });
  revalidatePath(SETTINGS_PATH);
  return { hosts: row.hosts };
}

/** Stop allowing a host and disconnect every assistant that uses it. Admin only. */
export async function removeAssistantConnectorHost(input: { host: string }): Promise<HostResult> {
  const { user } = await requireRole("admin");
  const parsed = z.object({ host: z.string().max(300) }).safeParse(input);
  const host = parsed.success ? normalizeConnectorHost(parsed.data.host) : null;
  if (!host) return { error: "That address is not on the list." };
  const { hosts, disconnected } = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(workspaceSettings)
      .set({
        assistantConnectorHosts: sql`array_remove(${workspaceSettings.assistantConnectorHosts}, ${host}::text)`,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(eq(workspaceSettings.id, "workspace"))
      .returning({ hosts: workspaceSettings.assistantConnectorHosts });
    return { hosts: row?.hosts ?? [], disconnected: await revokeConnectionsForHost(tx, host) };
  });
  await logActivity({
    actorId: user.id,
    entityType: "workspace_settings",
    entityId: "workspace",
    action: "update",
    summary: `Stopped allowing AI assistants from ${host} (${disconnected} disconnected)`,
  });
  revalidatePath(SETTINGS_PATH);
  return { hosts };
}

/** Disconnect one approved assistant. Admin only. */
export async function revokeAssistantConnection(input: { id: string }): Promise<{ error?: string }> {
  const { user } = await requireRole("admin");
  const parsed = z.object({ id: z.string().min(1).max(200) }).safeParse(input);
  if (!parsed.success) return { error: "That assistant is no longer connected." };
  const removed = await revokeConnection(parsed.data.id);
  if (removed) {
    await logActivity({
      actorId: user.id,
      entityType: "workspace_settings",
      entityId: "workspace",
      action: "update",
      summary: "Disconnected an AI assistant",
    });
  }
  revalidatePath(SETTINGS_PATH);
  return {};
}
