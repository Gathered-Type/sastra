"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { requireProjectCapability } from "@/lib/auth/project-access";
import { db } from "@/lib/db";
import { projects } from "@/lib/db/schema";
import { beginGoogleDriveFolderPicker } from "./google-drive-picker";

/** Start Google Drive folder selection for a project the current user manages. */
export async function startProjectDriveFolderPicker(projectId: string) {
  const id = z.uuid().parse(projectId);
  const { session } = await requireProjectCapability(id);
  const [project] = await db.select({ slug: projects.slug }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!project) throw new Error("This project no longer exists.");
  return beginGoogleDriveFolderPicker(id, project.slug, session.id);
}

/** Remove a project's linked Drive folder. Manager+. */
export async function clearProjectDriveFolder(projectId: string) {
  await requireProjectCapability(projectId);
  const [row] = await db
    .update(projects)
    .set({
      driveFolderId: null,
      driveFolderName: null,
      driveFolderUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId))
    .returning({ slug: projects.slug });
  revalidatePath("/projects");
  if (row) revalidatePath(`/projects/${row.slug}`);
}
