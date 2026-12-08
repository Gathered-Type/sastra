import "server-only";

import { and, asc, desc, eq, getTableColumns, inArray, isNull, ne, or, sql } from "drizzle-orm";

import { requireDonationAdmin, requireRole } from "@/lib/auth/guards";
import { toCents } from "@/lib/budget/reconcile-math";
import { db } from "@/lib/db";
import {
  bookSeries, bookSeriesBooks, bookSeriesCampaigns, bookSeriesChanges, bookSeriesGifts,
  bookSeriesTransfers, bookSeriesTransferSources, budgetItems, fundingReceipts, projectBudgetSettings, projects, user,
} from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { sameSeriesCosts, seriesReturnLimit, summarizeBookSeries } from "./model";

const seriesSelect = { id: bookSeries.id, name: bookSeries.name, currency: bookSeries.currency, status: bookSeries.status };
const transferSelect = {
  id: bookSeriesTransfers.id, seriesId: bookSeries.id, seriesName: bookSeries.name, net: bookSeriesTransfers.net,
  bookedOn: bookSeriesTransfers.bookedOn, currency: bookSeries.currency, scope: bookSeriesTransfers.scope,
};

function listBooks(seriesIds: string[]) {
  return db.select({
    ...getTableColumns(bookSeriesBooks),
    title: projects.title, slug: projects.slug, projectStatus: projects.status, kind: projects.kind,
    currency: projectBudgetSettings.currency,
    assigned: sql<string>`coalesce((select sum(net) from book_series_transfers where book_id = ${bookSeriesBooks.id}), 0)`,
  }).from(bookSeriesBooks).innerJoin(projects, eq(projects.id, bookSeriesBooks.projectId))
    .leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, projects.id))
    .where(and(inArray(bookSeriesBooks.seriesId, seriesIds), ne(bookSeriesBooks.status, "removed")))
    .orderBy(asc(bookSeriesBooks.createdAt), asc(projects.title));
}

function sumGifts(seriesIds: string[]) {
  return db.select({
    seriesId: bookSeriesGifts.seriesId,
    gross: sql<string>`sum(${bookSeriesGifts.gross})`,
    net: sql<string>`sum(${bookSeriesGifts.net})`,
  }).from(bookSeriesGifts).where(and(inArray(bookSeriesGifts.seriesId, seriesIds), isNull(bookSeriesGifts.voidedAt)))
    .groupBy(bookSeriesGifts.seriesId);
}

function summary(books: Awaited<ReturnType<typeof listBooks>>, receipts?: Awaited<ReturnType<typeof sumGifts>>[number]) {
  return summarizeBookSeries({
    grossCents: toCents(receipts?.gross), netCents: toCents(receipts?.net),
    books: books.map(row => ({ goalCents: row.goal === null ? null : toCents(row.goal), assignedCents: toCents(row.assigned), status: row.status })),
  });
}

export async function listBookSeries() {
  await requireRole("manager");
  const all = await db.select(seriesSelect).from(bookSeries).orderBy(asc(bookSeries.name), asc(bookSeries.id));
  if (!all.length) return [];
  const ids = all.map(series => series.id);
  const [books, gifts] = await Promise.all([listBooks(ids), sumGifts(ids)]);
  const booksBySeries = Map.groupBy(books, book => book.seriesId);
  const giftsBySeries = new Map(gifts.map(row => [row.seriesId, row]));
  return all.map(series => ({ ...series, totals: summary(booksBySeries.get(series.id) ?? [], giftsBySeries.get(series.id)) }));
}

export async function listSeriesChoices() {
  await requireRole("manager");
  return db.select(seriesSelect).from(bookSeries).where(ne(bookSeries.status, "archived")).orderBy(asc(bookSeries.name));
}

export async function listSeriesBookChoices(currency: string) {
  await requireRole("manager");
  const [rows, workspace] = await Promise.all([
    db.select({
      id: projects.id,
      title: projects.title,
      slug: projects.slug,
      currency: projectBudgetSettings.currency,
      membership: { id: bookSeries.id, name: bookSeries.name },
    })
      .from(projects).leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, projects.id))
      .leftJoin(bookSeriesBooks, and(eq(bookSeriesBooks.projectId, projects.id), eq(bookSeriesBooks.status, "active")))
      .leftJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId))
      .where(and(or(isNull(projects.kind), eq(projects.kind, "book")), ne(projects.status, "cancelled")))
      .orderBy(asc(sql`${bookSeriesBooks.id} is not null`), asc(projects.title), asc(projects.id)),
    getWorkspaceSettings(),
  ]);
  return rows.map(({ currency: bookCurrency, ...book }) => ({
    ...book,
    currencyMatches: (bookCurrency ?? workspace.defaultCurrency) === currency,
  }));
}

export type SeriesBookChoice = Awaited<ReturnType<typeof listSeriesBookChoices>>[number];

function listCostLines(projectIds: string[]) {
  return db.select({
    id: budgetItems.id, projectId: budgetItems.projectId, amount: budgetItems.amount,
    spent: budgetItems.amountSpent, label: budgetItems.label, currency: budgetItems.currency,
  }).from(budgetItems).where(and(inArray(budgetItems.projectId, projectIds), isNull(budgetItems.printRunId)))
    .orderBy(asc(budgetItems.sortOrder), asc(budgetItems.label));
}

export async function loadBookSeries(id: string) {
  await requireRole("manager");
  const [series] = await db.select(seriesSelect).from(bookSeries).where(eq(bookSeries.id, id));
  if (!series) return null;
  const [books, [gifts], transfers, history, workspace] = await Promise.all([
    listBooks([id]),
    sumGifts([id]),
    db.select({
      ...transferSelect, title: projects.title, bookId: bookSeriesTransfers.bookId,
      refunded: sql<boolean>`${bookSeriesTransfers.refundId} is not null`,
    }).from(bookSeriesTransfers).innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
      .innerJoin(projects, eq(projects.id, bookSeriesBooks.projectId))
      .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId)).where(eq(bookSeries.id, id))
      .orderBy(desc(bookSeriesTransfers.bookedOn), desc(bookSeriesTransfers.createdAt)).limit(50),
    db.select({
      id: bookSeriesChanges.id, event: bookSeriesChanges.event, title: projects.title,
      actor: user.name, date: bookSeriesChanges.createdAt,
      oldGoal: sql<string | null>`${bookSeriesChanges.before}->>'goal'`,
      goal: sql<string | null>`${bookSeriesChanges.after}->>'goal'`,
    }).from(bookSeriesChanges).leftJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesChanges.bookId))
      .leftJoin(projects, eq(projects.id, bookSeriesBooks.projectId)).leftJoin(user, eq(user.id, bookSeriesChanges.createdBy))
      .where(and(eq(bookSeriesChanges.seriesId, id), inArray(bookSeriesChanges.event, ["book_added", "goal_changed", "book_closed", "series_created", "series_changed"])))
      .orderBy(desc(bookSeriesChanges.createdAt)).limit(30),
    getWorkspaceSettings(),
  ]);
  const projectIds = [...new Set(books.map(book => book.projectId))];
  const [costLines, otherReceipts, seriesFunds] = projectIds.length ? await Promise.all([
    listCostLines(projectIds),
    db.select({
      projectId: fundingReceipts.projectId,
      total: sql<string>`sum(coalesce(${fundingReceipts.actualNetAmount}, ${fundingReceipts.expectedNetAmount}, ${fundingReceipts.amount}))`,
    }).from(fundingReceipts).where(and(inArray(fundingReceipts.projectId, projectIds), eq(fundingReceipts.currency, series.currency), isNull(fundingReceipts.printRunId)))
      .groupBy(fundingReceipts.projectId),
    db.select({ projectId: bookSeriesBooks.projectId, total: sql<string>`sum(${bookSeriesTransfers.net})` })
      .from(bookSeriesTransfers).innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
      .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId))
      .where(and(inArray(bookSeriesBooks.projectId, projectIds), eq(bookSeries.currency, series.currency))).groupBy(bookSeriesBooks.projectId),
  ]) : [[], [], []];
  const byProject = Map.groupBy(costLines, line => line.projectId);
  const otherByProject = new Map(otherReceipts.map(row => [row.projectId, toCents(row.total)]));
  const seriesByProject = new Map(seriesFunds.map(row => [row.projectId, toCents(row.total)]));
  return {
    ...series, totals: summary(books, gifts), transfers, history,
    matchesWorkspaceCurrency: series.currency === workspace.defaultCurrency,
    books: books.map(book => {
      const all = byProject.get(book.projectId) ?? [];
      const live = all.filter(line => line.currency === series.currency);
      const goalCents = book.goal === null ? null : toCents(book.goal);
      const assignedCents = toCents(book.assigned);
      const currencyMatches = (book.currency ?? workspace.defaultCurrency) === series.currency;
      const costChanged = !sameSeriesCosts(book.costLines, live);
      const selectedIds = new Set(book.costLines.map(line => line.id));
      const selected = selectedIds.size ? live.filter(line => selectedIds.has(line.id)) : live;
      const directReceivedCents = otherByProject.get(book.projectId) ?? 0;
      const projectSeriesCents = seriesByProject.get(book.projectId) ?? 0;
      const otherReceivedCents = directReceivedCents + projectSeriesCents - assignedCents;
      const returnLimitCents = selectedIds.size && selected.length !== selectedIds.size ? 0 : seriesReturnLimit({
        assigned: assignedCents, otherCoverage: Math.min(toCents(book.otherFunding), Math.max(0, otherReceivedCents)), netFunds: directReceivedCents + projectSeriesCents,
        scopedSpend: selected.reduce((sum, line) => sum + toCents(line.spent), 0), totalSpend: live.reduce((sum, line) => sum + toCents(line.spent), 0),
      });
      return {
        ...book, goalCents, assignedCents, currencyMatches, costChanged, returnLimitCents,
        needsAssignmentCents: goalCents === null || book.status !== "active" ? null : Math.max(0, goalCents - assignedCents),
        costs: live,
        otherReceivedCents,
        coverageChanged: toCents(book.otherFunding) > otherReceivedCents,
      };
    }),
  };
}

/** Find the original external rows that supplied one internal assignment. */
export async function listSeriesAssignmentDonationIds(seriesId: string, assignmentId: string) {
  await requireDonationAdmin(`/donations?series=${seriesId}&assignment=${assignmentId}`);
  const rows = await db.selectDistinct({ id: bookSeriesGifts.donationId })
    .from(bookSeriesTransfers)
    .innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
    .innerJoin(bookSeriesTransferSources, eq(bookSeriesTransferSources.transferId, bookSeriesTransfers.id))
    .innerJoin(bookSeriesGifts, or(eq(bookSeriesGifts.id, bookSeriesTransferSources.giftId), eq(bookSeriesGifts.id, bookSeriesTransfers.refundId)))
    .where(and(eq(bookSeriesBooks.seriesId, seriesId), eq(bookSeriesTransfers.id, assignmentId)));
  return rows.map(row => row.id);
}

export async function listSeriesCampaigns(id: string) {
  await requireDonationAdmin(`/book-series/${id}`);
  return db.select({ key: bookSeriesCampaigns.key, label: bookSeriesCampaigns.label }).from(bookSeriesCampaigns)
    .where(eq(bookSeriesCampaigns.seriesId, id)).orderBy(asc(bookSeriesCampaigns.label));
}

export async function getProjectSeriesMembership(projectId: string) {
  await requireRole("manager");
  const [row] = await db.select({
    seriesId: bookSeries.id, name: bookSeries.name, currency: bookSeries.currency, status: bookSeries.status,
    scope: bookSeriesBooks.scope, goal: bookSeriesBooks.goal,
    assigned: sql<string>`coalesce((select sum(net) from book_series_transfers where book_id = ${bookSeriesBooks.id}), 0)`,
  }).from(bookSeriesBooks).innerJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId))
    .where(and(eq(bookSeriesBooks.projectId, projectId), eq(bookSeriesBooks.status, "active")));
  return row ?? null;
}

/** The caller authorizes access to the project budget. No donor data crosses this boundary. */
export async function listProjectSeriesTransfers(projectId: string) {
  return db.select(transferSelect).from(bookSeriesTransfers)
    .innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
    .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId))
    .where(eq(bookSeriesBooks.projectId, projectId))
    .orderBy(desc(bookSeriesTransfers.bookedOn), desc(bookSeriesTransfers.createdAt));
}

export type SeriesDetail = NonNullable<Awaited<ReturnType<typeof loadBookSeries>>>;
export type SeriesBook = SeriesDetail["books"][number];
export type SeriesProjectTransfer = Awaited<ReturnType<typeof listProjectSeriesTransfers>>[number];
