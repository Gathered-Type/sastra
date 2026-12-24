import { beforeEach, expect, it, vi } from "vitest";
import { files, lectioOperations, lectioProjectLinks, lectioUserLinks, projectMembers, user } from "@/lib/db/schema";
import { requestLectioAssignment } from "./assignment-actions";
import { requestLectioSourceImport } from "./source-actions";
import { syncLectioPlanning } from "./sync";

const mocks = vi.hoisted(() => ({ select: vi.fn(), insert: vi.fn(), update: vi.fn(), send: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireUser: async () => ({ user: { id: "manager" } }) }));
vi.mock("@/lib/auth/project-access", () => ({ requireProjectCapability: vi.fn() }));
vi.mock("@/lib/workspace/queries", () => ({ getWorkspaceSettings: async () => ({ enabledModules: ["lectio"] }) }));
vi.mock("@/lib/r2", () => ({ getObjectBuffer: async () => Buffer.from("doc") }));
vi.mock("./guard", () => ({ lockActiveConnection: async () => ({ id: "team" }) }));
vi.mock("./client", () => ({ lectioRequest: mocks.send }));
vi.mock("@/lib/db", () => {
  const tx = { select: mocks.select, insert: mocks.insert, update: mocks.update };
  return { db: { ...tx, transaction: async (run: (value: unknown) => unknown) => run(tx), delete: () => ({ where: vi.fn() }) } };
});

const actor = { id: "match", userId: "manager", remoteUserId: "lectio-manager" };
const teammate = { id: "assignee", userId: "translator", remoteUserId: "lectio-translator" };
const project = { id: "link", projectId: "book", remoteProjectId: "remote", connectionId: "team", generation: 1,
  state: "active", lastVersion: 1, snapshot: { documents: [{ id: "doc", steps: [{ key: "translate" }] }] } };
const assignment = () => requestLectioAssignment("book", "doc", "translate", "translator", 1);
const source = () => requestLectioSourceImport("book", "attachment");
let matches: typeof actor[];
let manager: boolean;
let pending: { state: string; kind: string; lastError?: string } | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  matches = [actor, teammate]; manager = true; pending = undefined;
  mocks.select.mockImplementation((fields?: { link?: unknown; operation?: unknown }) => ({ from(table: unknown) {
    const rows = fields?.link ? [] : fields?.operation ? [{ operation: pending, connection: { id: "team" } }]
      : table === lectioProjectLinks ? [project] : table === lectioUserLinks ? matches
      : table === files ? [{ file: { originalName: "book.docx", sizeBytes: 3, r2Key: "object" } }]
      : table === projectMembers ? [teammate] : table === user ? [{ isActive: true, role: manager ? "manager" : "member" }]
      : table === lectioOperations && pending ? [pending] : [];
    const query = Object.assign(Promise.resolve(rows), {
      where: () => query, innerJoin: () => query, orderBy: () => query, for: async () => rows, limit: async () => rows,
    });
    return query;
  } }));
  mocks.insert.mockReturnValue({ values: async (values: { kind: string }) => { pending = { ...values, state: "pending" }; } });
  mocks.update.mockReturnValue({ set: (changes: object) => ({ where: async () => Object.assign(pending!, changes) }) });
});

it.each([
  ["assignment", assignment, { assigneeId: teammate.remoteUserId }],
  ["source-file", source, { sourceFileId: "attachment" }],
] as const)("delivers a matched manager's %s without shared sign-in", async (kind, request, expected) => {
  expect(await request()).toEqual({ queued: true });
  expect((await syncLectioPlanning()).delivered).toBe(1);
  expect(mocks.send).toHaveBeenCalledWith(expect.anything(), `/api/integrations/sastra/v1/${kind}`,
    expect.objectContaining({ actorId: actor.remoteUserId, ...expected }), expect.any(String));
  expect(pending?.state).toBe("done");
});

it("parks a queued assignment when its recipient was rematched to the same account", async () => {
  expect(await assignment()).toEqual({ queued: true });
  matches = [actor, { ...teammate, id: "replacement" }];
  await syncLectioPlanning();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(pending).toMatchObject({ state: "parked", lastError: "identity_changed" });
});

it("withholds a queued source file if the manager lost project authority", async () => {
  expect(await source()).toEqual({ queued: true });
  manager = false;
  await syncLectioPlanning();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(pending).toMatchObject({ state: "parked", lastError: "actor_authority_removed" });
});
