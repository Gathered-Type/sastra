import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { lectioConnections, lectioOperations, lectioProjectLinks, phases, phaseTemplates, units } from "@/lib/db/schema";

export async function projectConnectionDetails(projectId: string) {
  const [localPhases, connections, links, existingUnits] = await Promise.all([
    db.select({ id: phases.id, name: phases.name, templateId: phaseTemplates.planTemplateId }).from(phases).leftJoin(phaseTemplates, eq(phases.sourcePhaseTemplateId, phaseTemplates.id)).where(eq(phases.projectId, projectId)).orderBy(phases.orderIndex),
    db.select({ id: lectioConnections.id, teamName: lectioConnections.teamName }).from(lectioConnections).where(eq(lectioConnections.state, "active")),
    db.select({ link: lectioProjectLinks, origin: lectioConnections.origin }).from(lectioProjectLinks).innerJoin(lectioConnections, eq(lectioConnections.id, lectioProjectLinks.connectionId)).where(and(eq(lectioProjectLinks.projectId, projectId), inArray(lectioProjectLinks.state, ["active", "linking"]))),
    db.select({ id: units.id, name: units.name }).from(units).where(eq(units.projectId, projectId)).orderBy(units.orderIndex),
  ]);
  const row = links[0];
  const [creation] = row?.link.remoteProjectId.startsWith("pending-") ? await db.select({ error: lectioOperations.lastError }).from(lectioOperations).where(and(eq(lectioOperations.connectionId, row.link.connectionId), eq(lectioOperations.operationId, `create-${row.link.projectKey}`), eq(lectioOperations.direction, "out"))) : [];
  const link = row ? { id: row.link.id, generation: row.link.generation, state: row.link.state, snapshot: row.link.snapshot, lastError: row.link.lastError,
    reviewRequired: !row.link.remoteProjectId.startsWith("pending-") && row.link.state === "linking" && !row.link.stageMap.length,
    lastAppliedAt: row.link.lastAppliedAt?.toISOString() ?? null, href: row.link.remoteProjectId.startsWith("pending-") ? null : `${row.origin}/translate/${encodeURIComponent(row.link.remoteProjectId)}` } : null;
  if (link && creation?.error) link.lastError = creation.error;
  return { phases: localPhases, connections, existingUnits, link, connectionId: row?.link.connectionId };
}
