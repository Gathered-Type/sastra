import "server-only";
import { and, inArray, isNull, or, sql } from "drizzle-orm";
import { projects } from "@/lib/db/schema";
import { can, canInProject } from "@/lib/auth/policy";
import type { IntegrationTransaction, LectioConnection } from "./endpoint";
import { matchedLectioActor } from "./identity";
import { identifier, object, string } from "./protocol/contract";
import { rankProjectMatches } from "./protocol/project-matches";

/** Only projects the matched person can manage are exposed to the connected team. */
export async function projectMatches(tx: IntegrationTransaction, connection: LectioConnection, input: unknown) {
  const body = object(input), actorId = identifier(body.actorId);
  const sourceProjectId = typeof body.lectioProjectId === "string" ? identifier(body.lectioProjectId) : "";
  const search = { name: string(body.name, 200), sourceLanguage: string(body.sourceLanguage, 100), targetLanguage: string(body.targetLanguage, 100) };
  const person = await matchedLectioActor(tx, connection.id, actorId);
  // The signed team connection authorizes new projects independently of directory access.
  const creation = { allowCreate: connection.autoCreate, profileVersion: connection.profile.version ?? null };
  if (!person || !canInProject(person, "project.edit", "scope", ["scope"])) {
    return { ...creation, projects: [], truncated: false };
  }
  const rows = await tx.select({ id: projects.id, name: projects.title, slug: projects.slug, sourceLanguage: projects.sourceLanguage, targetLanguage: projects.targetLanguage }).from(projects)
    .where(and(or(isNull(projects.kind), inArray(projects.kind, ["book", "article"])),
      can(person.role, "project.edit") ? undefined : sql`exists(select 1 from project_managers where project_id=${projects.id} and user_id=${person.id})`,
      sql`not exists(select 1 from lectio_project_links where project_id=${projects.id} and (state in ('active','linking') or connection_id <> ${connection.id} or remote_project_id <> ${sourceProjectId}))`))
    .orderBy(sql`case when lower(${projects.title}) = lower(${search.name}) then 0 else 1 end`, projects.title).limit(1000);
  return { ...creation,
    projects: rankProjectMatches(rows.map(row => ({ ...row, sourceLanguage: row.sourceLanguage || "", targetLanguage: row.targetLanguage || "" })), search), truncated: rows.length === 1000 };
}
