import { confirmedMatches } from "@/lib/lectio/identity";
import { and, desc, eq, sql } from "drizzle-orm";
import { projectConnectionDetails } from "@/lib/lectio/project-connection-details";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { hasProjectCapability } from "@/lib/auth/project-access";
import { db } from "@/lib/db";
import { lectioOperations, files, fileAttachments, lectioTaskLinks, lectioUserLinks, projectMembers, user, projects, tasks } from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { moduleEnabled } from "@/lib/workspace/modules";
import { SourceImport } from "@/components/lectio/source-import";
import { AssignmentRequest } from "@/components/lectio/assignment-request";
import { ProjectTranslation } from "@/components/lectio/project-translation";
export const metadata = { title: "Translation" };
export default async function TranslationPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireUser();
  if (!moduleEnabled((await getWorkspaceSettings()).enabledModules, "lectio")) notFound();
  const { slug } = await params;
  const [project] = await db.select({ id: projects.id, title: projects.title, kind: projects.kind, sourceLanguage: projects.sourceLanguage, targetLanguage: projects.targetLanguage }).from(projects).where(eq(projects.slug, slug));
  if (!project) notFound();
  const [canManage, details, reopens] = await Promise.all([
    hasProjectCapability(session.user, project.id, "project.edit"),
    projectConnectionDetails(project.id),
    db.select({ id: tasks.id, title: tasks.title }).from(lectioTaskLinks).innerJoin(tasks, eq(tasks.id, lectioTaskLinks.taskId))
      .where(and(eq(tasks.projectId, project.id), eq(lectioTaskLinks.reopenPending, true), eq(lectioTaskLinks.active, true))),
  ]);
  const { link, connections, phases: localPhases, existingUnits, connectionId } = details;
  const people = link && connectionId && canManage ? await db.select({ id: user.id, name: user.name }).from(lectioUserLinks)
    .innerJoin(user, and(eq(user.id, lectioUserLinks.userId), eq(user.isActive, true)))
    .innerJoin(projectMembers, and(eq(projectMembers.userId, user.id), eq(projectMembers.projectId, project.id)))
    .where(confirmedMatches(connectionId)) : [];
  const operations = link && connectionId && canManage ? await db.select({ id: lectioOperations.id, state: lectioOperations.state, result: lectioOperations.result, error: lectioOperations.lastError }).from(lectioOperations)
    .where(and(eq(lectioOperations.connectionId, connectionId), eq(lectioOperations.kind, "assignment"), sql`${lectioOperations.payload}->>'linkId' = ${link.id}`)).orderBy(desc(lectioOperations.createdAt)).limit(10) : [];
  const sourceFiles = canManage && link ? await db.select({ id: files.id, name: files.originalName, size: files.sizeBytes }).from(files)
    .innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id)).where(and(eq(files.status, "ready"), eq(fileAttachments.targetType, "project"), eq(fileAttachments.targetId, project.id))) : [];
  const sourceOperations = canManage && link ? await db.select().from(lectioOperations).where(and(eq(lectioOperations.connectionId, connectionId), eq(lectioOperations.kind, "source-file"), sql`${lectioOperations.payload}->>'linkId' = ${link.id}`)).orderBy(desc(lectioOperations.createdAt)).limit(30) : [];
  const query = await searchParams;
  return <div className="space-y-5"><ProjectTranslation canConfigure={["admin", "super_admin"].includes(session.user.role ?? "")} projectKind={project.kind} projectId={project.id} projectName={project.title} sourceLanguage={project.sourceLanguage || ""} targetLanguage={project.targetLanguage || ""} initialConnectionId={typeof query.lectioConnectionId === "string" ? query.lectioConnectionId : undefined} initialRemoteProjectId={typeof query.lectioProjectId === "string" ? query.lectioProjectId : undefined} canManage={canManage} existingUnits={existingUnits} phases={localPhases} connections={connections} link={link} reopens={reopens} />{canManage && link?.state === "active" && link.snapshot ? <AssignmentRequest projectId={project.id} snapshot={link.snapshot} people={people} operations={operations} /> : null}
    {canManage && link?.state === "active" ? <SourceImport projectId={project.id} files={[...new Map(sourceFiles.filter(f => /\.(docx|odt|idml)$/i.test(f.name) && f.size <= 50 * 1024 * 1024).map(f => [f.id, f])).values()]} operations={sourceOperations.map(op => ({ id: op.id, state: op.state, result: op.result, error: op.lastError, name: String((op.payload.body as Record<string, unknown>)?.name || "Source document") }))} /> : null}</div>;
}
