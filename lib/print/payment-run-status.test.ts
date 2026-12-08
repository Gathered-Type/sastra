import { expect, it } from "vitest";
import { printRunStatusForPayments } from "./payment-run-status";

const run = { id: "run", status: "awaiting_payment" };
const deposit = { runId: run.id, paidAt: "2026-12-04T10:00:00Z" };
const final = { runId: run.id, paidAt: null as string | null };

it("advances immediately with the last optimistic receipt and restores the stage after rollback", () => {
  const saved = [deposit, final];
  expect(printRunStatusForPayments(run, saved)).toBe("awaiting_payment");
  const received = [deposit, { ...final, paidAt: "2026-12-04T11:00:00Z" }];
  expect(printRunStatusForPayments(run, received)).toBe("printing");
  expect(printRunStatusForPayments(run, saved)).toBe("awaiting_payment");
  expect(printRunStatusForPayments(run, [...received, { runId: "other", paidAt: null }])).toBe("printing");
});

it("does not clear payment waiting without a payment belonging to the run", () => {
  expect(printRunStatusForPayments(run, [])).toBe("awaiting_payment");
  expect(printRunStatusForPayments(run, [{ ...deposit, runId: "other" }])).toBe("awaiting_payment");
});

it("preserves recorded production and terminal stages when payments change", () => {
  expect(printRunStatusForPayments({ ...run, status: "shipping" }, [deposit, final])).toBe("shipping");
  expect(printRunStatusForPayments({ ...run, status: "cancelled" }, [deposit])).toBe("cancelled");
  expect(printRunStatusForPayments({ ...run, status: "completed" }, [deposit])).toBe("completed");
});
