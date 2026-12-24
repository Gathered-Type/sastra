import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { phases, tasks, units } from "@/lib/db/schema";
import { operationOwner } from "./operation-actor";
import * as browser from "./project-access";
import { can, type ProjectCapability } from "./policy";

export { hasProjectCapability } from "./project-access";

export async function requireProjectCapability(projectId: string | null | undefined, capability: ProjectCapability = "project.edit") {
  const user = operationOwner();
  if (!user) return browser.requireProjectCapability(projectId, capability);
  if (!can(user, capability)) throw new Error("Project access changed.");
  return { user };
}

export async function requireProjectRecord(kind: "task" | "phase" | "unit", id: string, capability: ProjectCapability = "project.edit") {
  if (!operationOwner()) return browser.requireProjectRecord(kind, id, capability);
  const table = kind === "task" ? tasks : kind === "phase" ? phases : units;
  const [row] = await db.select({ projectId: table.projectId }).from(table).where(eq(table.id, id));
  if (!row) throw new Error("Missing item.");
  return { ...await requireProjectCapability(row.projectId, capability), projectId: row.projectId };
}

export async function requireTaskEdit(taskId: string) {
  if (!operationOwner()) return browser.requireTaskEdit(taskId);
  const [task] = await db.select({ projectId: tasks.projectId, assignedTo: tasks.assignedTo, createdBy: tasks.createdBy })
    .from(tasks).where(eq(tasks.id, taskId));
  if (!task?.projectId) throw new Error("Choose a project task.");
  return { ...await requireProjectCapability(task.projectId, "tasks.manage"), task };
}
