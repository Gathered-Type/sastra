import { beforeEach, expect, it, vi } from "vitest";
import { getTableName } from "drizzle-orm";
const m = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: m }));
vi.mock("@/lib/email/thread-projects", () => ({
  ensureThreadProjectLink: vi.fn(),
}));
vi.mock("@/lib/email/known-project-match", () => ({}));
import { linkPrintThread } from "./email-link";
let saved: Record<string, unknown>;
let existingLink: { projectId: string; runId: string; contactId: string } | null;
let deliveryLocation: string | null;
beforeEach(() => {
  vi.resetAllMocks();
  existingLink = { projectId: "project", runId: "early-estimate", contactId: "printer" };
  deliveryLocation = null;
  m.select.mockImplementation(() => ({
    from: (table: Parameters<typeof getTableName>[0]) => {
      const name = getTableName(table);
      if (name === "print_runs") {
        if (existingLink) throw new Error("Must not guess a newer production run for this reply");
        return { where: () => ({ orderBy: () => ({ limit: async () => [] }) }) };
      }
      return {
        where: () => ({
          limit: async () => name === "workspace_settings"
            ? [{ deliveryLocation }]
            : existingLink ? [existingLink] : [],
          then: (resolve: (r: unknown) => unknown) => resolve([]),
        }),
      };
    },
  }));
  m.insert.mockReturnValue({
    values: (values: Record<string, unknown>) => {
      saved = values;
      return { onConflictDoUpdate: async () => undefined };
    },
  });
  m.update.mockReturnValue({
    set: () => ({ where: () => ({ returning: async () => [] }) }),
  });
});
it("keeps a printer reply on its original estimate request even when production runs exist and participant matching is unavailable", async () => {
  const result = await linkPrintThread({
    threadId: "thread",
    existingProjectId: "project",
    participantEmails: [],
    bodyText: "2000 copies at 0.75 per copy",
  });
  expect(result?.runId).toBe("early-estimate");
  expect(saved).toMatchObject({
    projectId: "project",
    runId: "early-estimate",
  });
});

it("counts a delivery line as a print signal only when it matches the workspace setting", async () => {
  existingLink = null;
  deliveryLocation = "  Bracken \t Dock  ";
  const input = {
    threadId: "thread",
    existingProjectId: "project",
    participantEmails: [],
  };

  await expect(linkPrintThread({
    ...input,
    bodyText: "250 copies\nCover: matte\nDeliver to another dock",
  })).resolves.toBeNull();
  expect(m.insert).not.toHaveBeenCalled();

  await linkPrintThread({
    ...input,
    bodyText: "250 copies\nCover: matte\nDeliver to   BRACKEN \tDock",
  });
  expect(saved).toMatchObject({ projectId: "project", matchedBy: "content" });
});

it.each([null, "", " \t  "])("ignores a delivery phrase when the location is %j", async (location) => {
  existingLink = null;
  deliveryLocation = location;

  await expect(linkPrintThread({
    threadId: "thread",
    existingProjectId: "project",
    participantEmails: [],
    bodyText: "250 copies\nCover: matte\nDeliver to Example Dispatch Dock",
  })).resolves.toBeNull();
  expect(m.insert).not.toHaveBeenCalled();
});
