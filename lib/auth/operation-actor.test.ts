import { expect, it, vi } from "vitest";
import { operationOwner, requireRole, requireUser, withOperationOwner } from "./operation-actor";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { select: () => ({ from: () => ({ where: lookup }) }) } }));
vi.mock("./guards", () => ({
  requireUser: async () => ({ user: { id: "browser" } }),
  requireRole: async () => ({ user: { id: "browser" } }),
}));

it("isolates concurrent reviewed actions from each other and browser requests", async () => {
  lookup.mockResolvedValueOnce([{ id: "one", role: "admin" }]).mockResolvedValueOnce([{ id: "two" }]);
  const run = (id: string) => withOperationOwner(id, async () => {
    await Promise.resolve();
    expect((await requireUser()).user.id).toBe(id);
    expect((await requireRole("manager")).user.role).toBe("manager");
    await expect(requireRole("admin")).rejects.toThrow();
  });
  await Promise.all([run("one"), run("two"), requireRole("admin").then(({ user }) => expect(user.id).toBe("browser"))]);
  expect(operationOwner()).toBeUndefined();
  expect((await requireUser()).user.id).toBe("browser");
});

it("rejects a missing owner and expires delayed callbacks even if the action failed", async () => {
  lookup.mockResolvedValueOnce([]);
  const work = vi.fn();
  await expect(withOperationOwner("removed", work)).rejects.toThrow();
  expect(work).not.toHaveBeenCalled();
  lookup.mockResolvedValueOnce([{ id: "one" }]);
  const gate = Promise.withResolvers<void>();
  let later: Promise<unknown> | undefined;
  await expect(withOperationOwner("one", async () => {
    later = gate.promise.then(requireUser);
    throw new Error("Failed");
  })).rejects.toThrow("Failed");
  gate.resolve();
  await expect(later).rejects.toThrow("Operation ended");
  expect(operationOwner()).toBeUndefined();
});
