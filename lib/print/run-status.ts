import "server-only";

import { and, eq, exists, isNull, notExists } from "drizzle-orm";

import { db } from "@/lib/db";
import { printPayments, printRuns } from "@/lib/db/schema";
import { printRunStatusForPayments } from "@/lib/print/payment-run-status";

export const PRINT_RUN_STATUS_ORDER = [
  "planning",
  "seeking_funding",
  "quote_requested",
  "quote_received",
  "proofing",
  "awaiting_payment",
  "printing",
  "shipping",
  "completed",
] as const;

/** Move a print run forward without downgrading or reopening a terminal run. */
export async function advancePrintRunStatus(
  runId: string,
  target: (typeof PRINT_RUN_STATUS_ORDER)[number]
) {
  const [run] = await db
    .select({ status: printRuns.status })
    .from(printRuns)
    .where(eq(printRuns.id, runId))
    .limit(1);
  if (!run || run.status === "cancelled") return false;

  const current = PRINT_RUN_STATUS_ORDER.indexOf(
    run.status as (typeof PRINT_RUN_STATUS_ORDER)[number]
  );
  const next = PRINT_RUN_STATUS_ORDER.indexOf(target);
  if (next < 0 || current >= next) return false;

  await db
    .update(printRuns)
    .set({ status: target, updatedAt: new Date() })
    .where(and(eq(printRuns.id, runId), eq(printRuns.status, run.status)));
  return true;
}

export async function advanceFullyPaidPrintRunStatus(runId: string) {
  const [run] = await db.select({ id: printRuns.id, status: printRuns.status })
    .from(printRuns).where(eq(printRuns.id, runId)).limit(1);
  if (!run || run.status !== "awaiting_payment") return false;
  const payments = await db.select({ runId: printPayments.runId, paidAt: printPayments.paidAt })
    .from(printPayments).where(eq(printPayments.runId, runId));
  if (printRunStatusForPayments(run, payments) === run.status) return false;
  const anyPayments = db.select({ id: printPayments.id }).from(printPayments)
    .where(eq(printPayments.runId, runId));
  const unpaidPayments = db.select({ id: printPayments.id }).from(printPayments)
    .where(and(eq(printPayments.runId, runId), isNull(printPayments.paidAt)));
  const [updated] = await db.update(printRuns)
    .set({ status: "printing", updatedAt: new Date() })
    .where(and(eq(printRuns.id, runId), eq(printRuns.status, "awaiting_payment"), exists(anyPayments), notExists(unpaidPayments)))
    .returning({ id: printRuns.id });
  return Boolean(updated);
}
