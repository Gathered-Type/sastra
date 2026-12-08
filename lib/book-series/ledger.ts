import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { toCents } from "@/lib/budget/reconcile-math";
import type { Db } from "@/lib/db";
import { bookSeriesBooks, bookSeriesGifts, bookSeriesTransfers, bookSeriesTransferSources } from "@/lib/db/schema";

export type SeriesTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export function ledgerAmount(cents: number) {
  return (cents / 100).toFixed(2);
}

export function revalidateBookSeries(ids: string[], projectSlugs: string[] = []) {
  revalidatePath("/projects");
  revalidatePath("/overview");
  revalidatePath("/book-series");
  for (const id of new Set(ids)) revalidatePath(`/book-series/${id}`);
  for (const slug of new Set(projectSlugs)) {
    revalidatePath(`/projects/${slug}`, "layout");
  }
}

export async function seriesGiftBalances(tx: SeriesTransaction, seriesId: string) {
  const rows = await tx.select({
    id: bookSeriesGifts.id,
    net: bookSeriesGifts.net,
    gross: bookSeriesGifts.gross,
    activeRefundNet: sql<string>`coalesce((select sum(refund.net) from book_series_gifts refund
      where refund.refund_of_id = ${bookSeriesGifts.id} and refund.voided_at is null), 0)`,
    activeRefundGross: sql<string>`coalesce((select sum(refund.gross) from book_series_gifts refund
      where refund.refund_of_id = ${bookSeriesGifts.id} and refund.voided_at is null), 0)`,
    drawn: sql<string>`coalesce((select sum(net) from book_series_transfer_sources
      where gift_id = ${bookSeriesGifts.id}), 0)`,
  }).from(bookSeriesGifts).where(and(
    eq(bookSeriesGifts.seriesId, seriesId),
    isNull(bookSeriesGifts.voidedAt),
    isNull(bookSeriesGifts.refundOfId),
  )).orderBy(asc(bookSeriesGifts.donationDate), asc(bookSeriesGifts.createdAt), asc(bookSeriesGifts.id));

  return rows.map(row => ({
    id: row.id,
    grossCents: toCents(row.gross) + toCents(row.activeRefundGross),
    netCents: toCents(row.net) + toCents(row.activeRefundNet),
    drawnCents: toCents(row.drawn),
    balanceCents: toCents(row.net) + toCents(row.activeRefundNet) - toCents(row.drawn),
  }));
}

export async function seriesBookAssigned(tx: SeriesTransaction, bookId: string) {
  const [row] = await tx.select({ net: sql<string>`coalesce(sum(${bookSeriesTransfers.net}), 0)` })
    .from(bookSeriesTransfers).where(eq(bookSeriesTransfers.bookId, bookId));
  return toCents(row?.net);
}

export async function seriesBookSources(tx: SeriesTransaction, bookId: string) {
  return tx.select({
    id: bookSeriesTransferSources.giftId,
    net: sql<string>`sum(${bookSeriesTransferSources.net})`,
  }).from(bookSeriesTransferSources)
    .innerJoin(bookSeriesTransfers, eq(bookSeriesTransferSources.transferId, bookSeriesTransfers.id))
    .innerJoin(bookSeriesGifts, eq(bookSeriesTransferSources.giftId, bookSeriesGifts.id))
    .where(eq(bookSeriesTransfers.bookId, bookId)).groupBy(bookSeriesGifts.id, bookSeriesTransferSources.giftId)
    .orderBy(asc(bookSeriesGifts.donationDate), asc(bookSeriesGifts.createdAt), asc(bookSeriesGifts.id));
}

export async function sourceBooks(tx: SeriesTransaction, giftId: string) {
  return tx.select({
    id: bookSeriesBooks.id, projectId: bookSeriesBooks.projectId, scope: bookSeriesBooks.scope,
    net: sql<string>`sum(${bookSeriesTransferSources.net})`,
  }).from(bookSeriesTransferSources)
    .innerJoin(bookSeriesTransfers, eq(bookSeriesTransferSources.transferId, bookSeriesTransfers.id))
    .innerJoin(bookSeriesBooks, eq(bookSeriesTransfers.bookId, bookSeriesBooks.id))
    .where(eq(bookSeriesTransferSources.giftId, giftId)).groupBy(bookSeriesBooks.id)
    .orderBy(asc(bookSeriesBooks.createdAt), asc(bookSeriesBooks.id));
}

export async function writeSeriesTransfer(tx: SeriesTransaction, value: {
  id?: string; bookId: string; scope: string; netCents: number; bookedOn: string;
  draws: { id: string; cents: number }[]; actorId: string; reason?: string; refundId?: string;
}) {
  const id = value.id ?? randomUUID();
  await tx.insert(bookSeriesTransfers).values({
    id, bookId: value.bookId, net: ledgerAmount(value.netCents), scope: value.scope,
    bookedOn: value.bookedOn, createdBy: value.actorId, reason: value.reason, refundId: value.refundId,
  });
  await tx.insert(bookSeriesTransferSources).values(value.draws.map(draw => ({
    transferId: id, giftId: draw.id, net: ledgerAmount(draw.cents),
  })));
}
