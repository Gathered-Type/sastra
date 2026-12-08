import { beforeEach, expect, it, vi } from "vitest";
const { transaction, access } = vi.hoisted(() => ({ transaction: vi.fn(), access: vi.fn() }));
vi.mock("@/lib/auth/guards", () => ({ requireRole: vi.fn().mockResolvedValue({ user: { id: "manager" } }) }));
vi.mock("@/lib/db", () => ({ db: { transaction } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("./readiness-engine", () => ({ reevaluateSharedMouPayments: vi.fn() }));
vi.mock("@/lib/imports/file-access", () => ({ getAccessibleExtractionFile: access }));
import { approveFundingReview, type FundingReviewInput } from "./funding-actions";
const input: FundingReviewInput = {
  importId: "00000000-0000-4000-8000-000000000045", name: "MoU", counterparty: "Partner",
  contactName: "Recipient", contactEmail: "recipient@example.org", signedDate: "2037-03-03",
  currency: "USD", total: 8750.27, ownerId: null,
  allocations: [{ projectId: "", amount: 6100.42 }, { projectId: "", amount: 2649.85 }],
  installments: [{ amount: 4375.14, trigger: "on_signing", earliestDate: null, paymentDueDate: null, description: "Signing", requirements: [] },
    { amount: 4375.13, trigger: "on_completion", earliestDate: null, paymentDueDate: null, description: "Delivery", requirements: ["DOCX", "MP3", "MP4"] }],
};
beforeEach(() => vi.clearAllMocks());
it("explains missing project mappings before starting a financial transaction", async () => {
  expect(await approveFundingReview(input)).toEqual({ error: "Select an existing project for every covered work." });
  expect(transaction).not.toHaveBeenCalled();
});
it("rejects duplicate mappings before starting a financial transaction", async () => {
  expect(await approveFundingReview({ ...input, allocations: input.allocations.map((row) => ({ ...row, projectId: input.importId })) }))
    .toEqual({ error: "Map each work to a different project." });
  expect(transaction).not.toHaveBeenCalled();
});

it("rejects cached funding approval when source-file access was revoked", async () => {
  const insert = vi.fn();
  const update = vi.fn();
  transaction.mockImplementation(async (callback) => callback({
    select: () => ({ from: () => ({ where: () => ({ for: async () => [{
      id: input.importId, fundingSourceKey: "fixture", fileId: "private-file", status: "extracted",
      extraction: { documentKind: "agreement", agreementType: "mou_only", mouPaymentSchedule: input.installments },
    }] }) }) }),
    insert, update,
  }));
  access.mockResolvedValue(null);
  const result = await approveFundingReview({ ...input, allocations: [
    { projectId: "11111111-1111-4111-8111-111111111111", amount: input.total },
  ] });
  expect(result).toEqual({ error: expect.stringContaining("Source document unavailable") });
  expect(access).toHaveBeenCalledWith("private-file", "manager");
  expect(insert).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
