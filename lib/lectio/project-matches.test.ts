import { expect, it } from "vitest";
import { lectioUserLinks, projects } from "@/lib/db/schema";
import { projectMatches } from "./project-matches";

const input = { name: "Book", sourceLanguage: "en", targetLanguage: "km", actorId: "creator" };
const connection = { id: "team", origin: "https://lectio.example", autoCreate: true, profile: { version: 3 } };
const manager = { id: "local", active: true, bot: false, role: "manager" };
const project = { id: "existing", slug: "book", name: "Book", sourceLanguage: "en", targetLanguage: "km" };

function review(person: typeof manager | undefined, setup = connection) {
  const tx = { select: () => ({ from(table: unknown) {
    const rows = table === lectioUserLinks && person ? [person]
      : table === projects ? [project] : [];
    const query = {
      innerJoin: () => query, where: () => query, for: async () => rows,
      orderBy: () => query, limit: async () => rows,
    };
    return query;
  } }) };
  return projectMatches(tx as never, setup as never, input);
}

it("offers team-approved creation without requiring a Sastra account or disclosing existing projects", async () => {
  expect(await review(undefined)).toMatchObject({ allowCreate: true, profileVersion: 3, projects: [] });
  expect(await review(undefined, { ...connection, autoCreate: false })).toMatchObject({ allowCreate: false, projects: [] });
});

it("lets an active matched manager review existing projects without shared sign-in", async () => {
  expect((await review({ ...manager, bot: true })).projects).toEqual([]);
  expect((await review({ ...manager, active: false })).projects).toEqual([]);
  expect((await review(manager)).projects).toMatchObject([{ id: "existing", match: "same_title" }]);
});
