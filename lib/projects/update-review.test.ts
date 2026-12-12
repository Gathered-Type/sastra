import { getTableName } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rows: new Map<string, unknown[]>(), ai: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructuredUsage: mocks.ai }));
vi.mock("@/lib/ai/usage", () => ({ assertWorkspaceAiBudget: vi.fn(), recordAiUsage: vi.fn() }));
vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({ from: (table: Parameters<typeof getTableName>[0]) => {
      const values = () => mocks.rows.get(getTableName(table)) ?? [];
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

it("grounds each update in its own funding paths and payments instead of treating an empty budget allocation as no funding", async () => {
  const now = new Date("2036-10-24T00:00:00Z");
  mocks.rows.set("project_updates", ["field-guide", "atlas"].map((projectId) => ({
    id: `update-${projectId}`, projectId, body: "Funding accepted.", createdAt: now, updatedAt: now,
    projectTitle: projectId, projectStatus: "active", projectPriority: "medium",
  })));
  const proposal = { projectId: "field-guide", id: "proposal", printRunId: null, partnerName: "Maple Foundation", status: "accepted", fundingPath: "invoice_only", agreedAmount: "1675.43", currency: "USD" };
  const payment = { projectId: "field-guide", proposalId: "proposal", printRunId: null, fundingBasis: "invoice_only", amount: "837.71", currency: "USD", paidAt: null };
  mocks.rows.set("proposal_submissions", [proposal]);
  mocks.rows.set("mou_payments", [payment]);
  mocks.rows.set("budget_items", [{ projectId: "field-guide", needed: 1675.43, secured: 0 }]);

  await reviewNewProjectUpdates();
  const messages = mocks.ai.mock.calls[0][1];
  const evidence = JSON.parse(messages[1].content.split("\n").slice(1).join("\n"));
  expect(evidence[0].project).toMatchObject({
    budget: { secured: 0 }, fundingProposals: [proposal], expectedPayments: [payment],
  });
  expect(evidence[1].project).toMatchObject({ fundingProposals: [], expectedPayments: [] });
});
