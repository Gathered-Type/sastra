import { getTableName } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rows: new Map<string, unknown[]>(), ai: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/workspace/queries", () => ({ getWorkspaceAiContext: vi.fn().mockResolvedValue({}), getWorkspaceSettings: vi.fn().mockResolvedValue({ timezone: "UTC" }) }));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructuredUsage: mocks.ai }));
vi.mock("@/lib/ai/usage", () => ({ assertWorkspaceAiBudget: vi.fn(), recordAiUsage: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: (fields: Record<string, unknown>) => ({ from: (table: Parameters<typeof getTableName>[0]) => {
      const tableName = getTableName(table);
      const values = () => mocks.rows.get(fields.parentId && tableName === "project_updates" ? "replies" : tableName) ?? [];
      const query = {
        innerJoin: () => query, leftJoin: () => query, where: () => query,
        orderBy: () => query, groupBy: () => query, limit: async () => values(),
        then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(values()).then(resolve),
      };
      return query;
    } }),
    transaction: async (callback: (tx: object) => Promise<void>) => callback({}),
  },
}));

import { reviewNewProjectUpdates } from "./update-review";

beforeEach(() => {
  mocks.rows.clear();
  vi.clearAllMocks();
  mocks.ai.mockResolvedValue({ data: { reviews: [] }, model: "example", usage: {} });
});

it("grounds each review in its own replies, received donations and commitments", async () => {
  const now = new Date("2036-10-24T00:00:00Z");
  mocks.rows.set("project_updates", ["field-guide", "atlas"].map((projectId) => ({
    id: `update-${projectId}`, projectId, body: "Funding accepted.", createdAt: now, updatedAt: now,
    projectTitle: projectId, projectStatus: "active", projectPriority: "medium",
  })));
  const proposal = { projectId: "field-guide", id: "proposal", printRunId: null, partnerName: "Maple Foundation", status: "accepted", fundingPath: "invoice_only", agreedAmount: "1675.43", currency: "USD" };
  const payment = { projectId: "field-guide", proposalId: "proposal", printRunId: null, fundingBasis: "invoice_only", amount: "837.71", currency: "USD", paidAt: null };
  const receipt = { projectId: "field-guide", id: "receipt", printRunId: null, amount: "821.00", currency: "USD", donation: true, expectedPaymentId: null, proposalId: null, invoiceLinked: false, sharedAgreementLinked: false };
  const reply = { parentId: "update-field-guide", body: "The partner confirmed we can go ahead without an agreement.", postedAt: now };
  mocks.rows.set("proposal_submissions", [proposal]);
  mocks.rows.set("mou_payments", [payment]);
  mocks.rows.set("budget_items", [{ projectId: "field-guide", needed: 1675.43, secured: 0 }]);
  mocks.rows.set("funding_receipts", [receipt]);
  mocks.rows.set("replies", [reply]);

  await reviewNewProjectUpdates();
  // One project per request: a model once put one book's payment on another.
  const requests = mocks.ai.mock.calls.map(([, messages]) => messages[1].content as string);
  expect(requests).toHaveLength(2);
  // Without the date, a model called a deadline "approaching" after it passed.
  expect(requests[0]).toMatch(/^Today is \d{4}-\d{2}-\d{2}\.\n/);
  const [[guide], [atlas]] = requests.map((content) => JSON.parse(content.split("\n").slice(2).join("\n")));
  expect(guide.project).toMatchObject({
    budget: [{ secured: 0 }], fundingProposals: [proposal], expectedPayments: [payment], fundingReceipts: [receipt],
  });
  expect(guide.update.recentReplies).toEqual([{ body: reply.body, postedAt: now.toISOString() }]);
  expect(atlas.project).toMatchObject({ id: "atlas", fundingProposals: [], expectedPayments: [], fundingReceipts: [] });
  expect(atlas.update.recentReplies).toEqual([]);
});

it("keeps the other reviews when one fails, and reports when all do", async () => {
  const now = new Date("2036-10-24T00:00:00Z");
  mocks.rows.set("project_updates", ["field-guide", "atlas"].map((projectId) => ({
    id: `update-${projectId}`, projectId, body: "Proofs sent.", createdAt: now, updatedAt: now,
  })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.ai.mockRejectedValueOnce(new Error("timed out"));
  await expect(reviewNewProjectUpdates()).resolves.toMatchObject({ found: 2 });
  mocks.ai.mockRejectedValue(new Error("timed out"));
  await expect(reviewNewProjectUpdates()).rejects.toThrow("timed out");
});
