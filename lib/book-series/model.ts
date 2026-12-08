import { toCents } from "@/lib/budget/reconcile-math";

export type SeriesTotalsInput = {
  grossCents: number;
  netCents: number;
  books: { goalCents: number | null; assignedCents: number; status: "active" | "funded" | "removed" }[];
};

export function summarizeBookSeries({ grossCents, netCents, books }: SeriesTotalsInput) {
  let goalCents = 0;
  let assignedCents = 0;
  let missingGoals = 0;
  let needsAssignmentCents = 0;
  let bookCount = 0;
  for (const book of books) {
    assignedCents += book.assignedCents;
    if (book.status === "funded") {
      // Keep the funded scope in the historical total. A refund on a closed
      // scope can reopen a book budget shortfall without reopening the ask.
      goalCents += book.assignedCents;
      continue;
    }
    if (book.status === "removed") continue;
    bookCount++;
    if (book.goalCents === null) {
      missingGoals++;
    } else {
      goalCents += book.goalCents;
      needsAssignmentCents += Math.max(0, book.goalCents - book.assignedCents);
    }
  }
  const readyCents = netCents - assignedCents;
  return {
    grossCents, netCents, goalCents, assignedCents, readyCents, missingGoals, bookCount,
    needsAssignmentCents,
    surplusCents: Math.max(0, readyCents - needsAssignmentCents),
    stillToRaiseCents: Math.max(0, needsAssignmentCents - readyCents),
    deductionsCents: grossCents - netCents,
  };
}

export function campaignKey(format: string | null, externalId: string | null, label: string | null) {
  const value = externalId?.trim() || label?.trim();
  // A saved import format is the source namespace. Campaign IDs can repeat
  // across platforms, and a display label may be shared by unrelated funds.
  if (!format || !value) return null;
  const key = JSON.stringify([format, externalId?.trim() ? "id" : "label", value]);
  return key.length <= 640 ? key : null;
}

export function planSeriesDraw(amountCents: number, sources: { id: string; balanceCents: number }[]) {
  const draws: { id: string; cents: number }[] = [];
  let left = amountCents;
  for (const { id, balanceCents } of sources) {
    if (left <= 0) break;
    const cents = Math.min(left, Math.max(0, balanceCents));
    if (!cents) continue;
    draws.push({ id, cents });
    left -= cents;
  }
  return left === 0 ? draws : null;
}

export function planSeriesRefund(input: {
  grossCents: number;
  netCents: number;
  availableCents: number;
  books: { id: string; balanceCents: number }[];
}, grossCents: number, netCents: number) {
  if (grossCents <= 0 || grossCents > input.grossCents || netCents < 0 || netCents > grossCents
    || input.netCents - netCents > input.grossCents - grossCents) return null;
  const fromBooks = Math.max(0, netCents - Math.max(0, input.availableCents));
  const allocated = input.books.reduce((sum, book) => sum + Math.max(0, book.balanceCents), 0);
  const recoverable = Math.min(fromBooks, allocated);
  return { draws: planSeriesDraw(recoverable, input.books) ?? [], shortfallCents: fromBooks - recoverable };
}

export function sameSeriesCosts(
  saved: { id: string; amount: string }[],
  current: { id: string; amount: string }[],
) {
  const amounts = new Map(current.map(line => [line.id, toCents(line.amount)]));
  return saved.every(line => amounts.get(line.id) === toCents(line.amount));
}

export function seriesReturnLimit(input: { assigned: number; otherCoverage: number; scopedSpend: number; netFunds: number; totalSpend: number }) {
  return Math.max(0, Math.min(
    input.netFunds - input.totalSpend,
    input.assigned - Math.max(0, input.scopedSpend - input.otherCoverage),
  ));
}

export function formatSeriesMoney(cents: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
}
