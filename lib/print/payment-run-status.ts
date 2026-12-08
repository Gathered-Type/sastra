type RunPayment = {
  runId: string;
  paidAt: Date | string | null;
};

export function printRunStatusForPayments(
  run: { id: string; status: string },
  payments: readonly RunPayment[]
): string {
  if (run.status !== "awaiting_payment") return run.status;
  const runPayments = payments.filter((payment) => payment.runId === run.id);
  return runPayments.length > 0 && runPayments.every((payment) => payment.paidAt)
    ? "printing"
    : run.status;
}
