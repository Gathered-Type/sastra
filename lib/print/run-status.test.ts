import { getTableName } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ select: vi.fn(), update: vi.fn(), set: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { select: m.select, update: m.update } }));
import { advanceFullyPaidPrintRunStatus } from "./run-status";

let run: { id: string; status: string };
let payments: Array<{ runId: string; paidAt: Date | null }>;
beforeEach(() => {
  vi.resetAllMocks();
  run = { id: "run", status: "awaiting_payment" };
  payments = [{ runId: run.id, paidAt: new Date() }];
  m.select.mockImplementation(() => ({ from: (table: Parameters<typeof getTableName>[0]) => {
    const result = Promise.resolve(getTableName(table) === "print_runs" ? [run] : payments);
    const query = { where: () => query, limit: () => result, then: result.then.bind(result) };
    return query;
  } }));
  m.set.mockReturnValue({ where: () => ({ returning: async () => [{ id: run.id }] }) });
  m.update.mockReturnValue({ set: m.set });
});

it("persists printing once all saved payments have been received", async () => {
  expect(await advanceFullyPaidPrintRunStatus(run.id)).toBe(true);
  expect(m.set).toHaveBeenCalledWith({ status: "printing", updatedAt: expect.any(Date) });
});

it("keeps the saved run waiting while a balance is unpaid or the payment schedule is empty", async () => {
  payments.push({ runId: run.id, paidAt: null });
  expect(await advanceFullyPaidPrintRunStatus(run.id)).toBe(false);
  payments = [];
  expect(await advanceFullyPaidPrintRunStatus(run.id)).toBe(false);
  expect(m.update).not.toHaveBeenCalled();
});

it("does not overwrite a later or closed stage", async () => {
  run.status = "shipping";
  expect(await advanceFullyPaidPrintRunStatus(run.id)).toBe(false);
  run.status = "cancelled";
  expect(await advanceFullyPaidPrintRunStatus(run.id)).toBe(false);
  expect(m.update).not.toHaveBeenCalled();
});
