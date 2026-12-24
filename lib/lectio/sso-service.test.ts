import { beforeEach, expect, it, vi } from "vitest";
import { activityLog, lectioSsoClients, lectioSsoIdentities, lectioUserLinks, user } from "@/lib/db/schema";
import { resolveSsoIdentity } from "./sso-service";

const mocks = vi.hoisted(() => ({
  select: vi.fn(), insert: vi.fn(), identity: null as null | { id: string; userId: string; subject?: string },
  membership: vi.fn(), matches: [] as { userId: string; remoteUserId: string }[],
}));
vi.mock("@/lib/db", () => ({ db: {
  select: mocks.select, insert: mocks.insert,
  transaction: async (run: (tx: unknown) => unknown) => run({ select: mocks.select, insert: mocks.insert }),
} }));
vi.mock("./guard", () => ({ lockActiveConnection: async () => ({ id: "connection-1", origin: "https://lectio.example", teamId: "team-1" }) }));
vi.mock("./cloud-eligibility", () => ({ assertLectioCloudEligibility: async () => "instance-1" }));
vi.mock("./client", () => ({ lectioRequest: mocks.membership }));

const issuer = "https://lectio.example/api/auth";
const local = { id: "sastra-person", name: "Teammate", email: "sastra-person@example.test", role: "manager", isActive: true, isBot: false };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.identity = null; mocks.matches = [];
  mocks.membership.mockResolvedValue({ active: true, teamId: "team-1" });
  mocks.select.mockReturnValue({ from: (table: unknown) => ({ where: () => {
    const rows = table === lectioSsoClients ? [{ enabled: true, issuer }] : table === lectioSsoIdentities ? mocks.identity ? [mocks.identity] : [] : table === user ? [local] : table === lectioUserLinks ? mocks.matches : [];
    return Object.assign(Promise.resolve(rows), { for: async () => rows });
  } }) });
  mocks.insert.mockImplementation((table: unknown) => ({ values: (values: unknown) => table === lectioSsoIdentities
    ? { returning: async () => [{ id: "identity-1", ...(values as object) }] }
    : Promise.resolve() }));
});

it("links an authenticated subject to the existing Sastra account without creating a teammate match", async () => {
  const result = await resolveSsoIdentity({ connectionId: "connection-1", issuer, subject: "lectio-person", linkUserId: local.id });
  expect(result.identity).toMatchObject({ userId: local.id, issuer, subject: "lectio-person" });
  expect(result.user).toBe(local);
  expect(mocks.insert.mock.calls.map(([table]) => table)).toEqual([lectioSsoIdentities, activityLog]);
});

it("refuses shared login from an administrator match alone", async () => {
  mocks.matches = [{ userId: local.id, remoteUserId: "unlinked-person" }];
  await expect(resolveSsoIdentity({ connectionId: "connection-1", issuer, subject: "unlinked-person" })).rejects.toThrow("link Lectio");
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("cannot rebind an existing Lectio identity to a different Sastra account", async () => {
  mocks.identity = { id: "existing-identity", userId: "another-sastra-person" };
  await expect(resolveSsoIdentity({ connectionId: "connection-1", issuer, subject: "lectio-person", linkUserId: local.id })).rejects.toThrow("already linked");
  expect(mocks.insert).not.toHaveBeenCalled();
});

it("does not recreate a removed admin match on subsequent shared sign-in", async () => {
  mocks.identity = { id: "existing-identity", userId: local.id, subject: "lectio-person" };
  const result = await resolveSsoIdentity({ connectionId: "connection-1", issuer, subject: "lectio-person" });
  expect(result.user).toBe(local);
  expect(mocks.insert).not.toHaveBeenCalled();
});
