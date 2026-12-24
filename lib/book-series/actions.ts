"use server";

import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { agendaToday } from "@/lib/agenda/queries";
import { requireDonationAdmin } from "@/lib/auth/guards";
import { requireRole } from "@/lib/auth/operation-actor";
import { toCents } from "@/lib/budget/reconcile-math";
import { db } from "@/lib/db";
import {
  bookSeries, bookSeriesBooks, bookSeriesChanges, bookSeriesTransfers, budgetItems,
  bookSeriesCampaigns, donationImports, donations, fundingReceipts, projectBudgetSettings, projects,
} from "@/lib/db/schema";
import { isBookProjectKind } from "@/lib/projects/print-funding";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import {
  ledgerAmount, revalidateBookSeries, seriesBookAssigned, seriesBookSources,
  seriesGiftBalances, writeSeriesTransfer, type SeriesTransaction,
} from "./ledger";
import { planSeriesDraw, sameSeriesCosts, seriesReturnLimit } from "./model";

export async function reviewSeriesBookCosts(input: { seriesId: string; projectId: string }) {
  await requireRole("manager");
  const parsed = z.object({ seriesId: z.string().uuid(), projectId: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return { error: "Choose a book project." };
  const { seriesId, projectId } = parsed.data;
  const [[series], [project], workspace] = await Promise.all([
    db.select({ currency: bookSeries.currency }).from(bookSeries).where(eq(bookSeries.id, seriesId)),
    db.select({ kind: projects.kind, status: projects.status, currency: projectBudgetSettings.currency }).from(projects)
      .leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, projects.id)).where(eq(projects.id, projectId)),
    getWorkspaceSettings(),
  ]);
  if (!series || !project || !isBookProjectKind(project.kind) || project.status === "cancelled") return { error: "Choose an available book project." };
  const [costs, [other], [previousSeries]] = await Promise.all([
    db.select({ id: budgetItems.id, amount: budgetItems.amount, label: budgetItems.label })
      .from(budgetItems).where(and(eq(budgetItems.projectId, projectId), isNull(budgetItems.printRunId), eq(budgetItems.currency, series.currency)))
      .orderBy(asc(budgetItems.sortOrder), asc(budgetItems.label)),
    db.select({ total: sql<string>`coalesce(sum(coalesce(${fundingReceipts.actualNetAmount}, ${fundingReceipts.expectedNetAmount}, ${fundingReceipts.amount})), 0)` })
      .from(fundingReceipts).where(and(eq(fundingReceipts.projectId, projectId), eq(fundingReceipts.currency, series.currency), isNull(fundingReceipts.printRunId))),
    txProjectSeriesFunding(db, projectId, series.currency, true),
  ]);
  return { costs, otherReceivedCents: toCents(other?.total) + toCents(previousSeries?.total), currencyMatches: (project.currency ?? workspace.defaultCurrency) === series.currency };
}

function txProjectSeriesFunding(client: Pick<SeriesTransaction, "select">, projectId: string, currency: string, historicalOnly = false) {
  return client.select({ total: sql<string>`coalesce(sum(${bookSeriesTransfers.net}), 0)` })
    .from(bookSeriesTransfers).innerJoin(bookSeriesBooks, eq(bookSeriesBooks.id, bookSeriesTransfers.bookId))
    .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesBooks.seriesId))
    .where(and(eq(bookSeriesBooks.projectId, projectId), eq(bookSeries.currency, currency),
      historicalOnly ? eq(bookSeriesBooks.status, "funded") : undefined));
}

const uuid = z.string().uuid();
const seriesName = z.string().trim().min(1).max(160);
const reason = z.string().trim().min(3).max(500);
const amountCents = z.number().int().min(0).max(99_999_999_999_999);
const planInput = z.object({
  seriesId: uuid, projectId: uuid, scope: z.string().trim().max(500),
  lineIds: z.array(uuid).max(100), goalCents: amountCents.nullable(),
  estimatedCostCents: amountCents.nullable(), otherFundingCents: amountCents,
  coverageNote: z.string().trim().max(500), bookId: uuid.optional(),
});

async function lockSeries(tx: SeriesTransaction, id: string) {
  const [series] = await tx.select().from(bookSeries).where(eq(bookSeries.id, id)).for("update");
  return series;
}

function directProjectFunds(client: Pick<SeriesTransaction, "select">, projectId: string, currency: string) {
  return client.select({
    total: sql<string>`coalesce(sum(coalesce(${fundingReceipts.actualNetAmount}, ${fundingReceipts.expectedNetAmount}, ${fundingReceipts.amount})), 0)`,
  }).from(fundingReceipts).where(and(
    eq(fundingReceipts.projectId, projectId), eq(fundingReceipts.currency, currency), isNull(fundingReceipts.printRunId),
  ));
}

async function eligibleBook(tx: SeriesTransaction, id: string) {
  const [project] = await tx.select({ id: projects.id, slug: projects.slug, kind: projects.kind, status: projects.status })
    .from(projects).where(eq(projects.id, id)).for("update");
  return project && isBookProjectKind(project.kind) && project.status !== "cancelled" ? project : null;
}

async function addInitialBook(tx: SeriesTransaction, input: { seriesId: string; projectId: string; actorId: string }) {
  const [book] = await tx.insert(bookSeriesBooks).values({
    seriesId: input.seriesId, projectId: input.projectId,
  }).returning({ id: bookSeriesBooks.id });
  await tx.insert(bookSeriesChanges).values({
    seriesId: input.seriesId, bookId: book.id, event: "book_added", createdBy: input.actorId,
  });
}

export async function createBookSeries(input: { requestId: string; name: string; projectId?: string }) {
  const session = await requireRole("manager");
  const parsed = z.object({ requestId: uuid, name: seriesName, projectId: uuid.optional() }).safeParse(input);
  if (!parsed.success) return { error: "Enter a series name and try again." };
  const value = parsed.data;
  const workspace = await getWorkspaceSettings();
  const result = await db.transaction(async tx => {
    const existing = await lockSeries(tx, value.requestId);
    if (existing) return existing.name === value.name ? { seriesId: existing.id } : { error: "This series was already created. Open it from Book series." };
    const project = value.projectId ? await eligibleBook(tx, value.projectId) : null;
    if (value.projectId && !project) return { error: "Choose a book project that can join the series." };
    if (project) {
      const [member] = await tx.select({ id: bookSeriesBooks.id }).from(bookSeriesBooks)
        .where(and(eq(bookSeriesBooks.projectId, project.id), eq(bookSeriesBooks.status, "active")));
      if (member) return { error: "This book already belongs to a series." };
    }
    const [created] = await tx.insert(bookSeries).values({
      id: value.requestId, name: value.name, currency: workspace.defaultCurrency,
    }).onConflictDoNothing().returning({ id: bookSeries.id });
    if (!created) return { seriesId: value.requestId };
    await tx.insert(bookSeriesChanges).values({
      seriesId: created.id, event: "series_created", after: { name: value.name }, createdBy: session.user.id,
    });
    if (project) await addInitialBook(tx, { seriesId: created.id, projectId: project.id, actorId: session.user.id });
    return { seriesId: created.id, slug: project?.slug };
  });
  if (result.seriesId) revalidateBookSeries([result.seriesId], result.slug ? [result.slug] : []);
  return result;
}

export async function saveSeriesBookPlan(input: z.input<typeof planInput>) {
  const session = await requireRole("manager");
  const parsed = planInput.safeParse(input);
  if (!parsed.success) return { error: "Check the book’s goal and try again." };
  const value = parsed.data;
  const workspace = await getWorkspaceSettings();
  const result = await db.transaction(async tx => {
    const series = await lockSeries(tx, value.seriesId);
    if (!series || series.status === "archived") return { error: "Choose a series that is available for changes." };
    const project = await eligibleBook(tx, value.projectId);
    if (!project) return { error: "Choose a book project that can join the series." };
    const [current] = await tx.select().from(bookSeriesBooks)
      .where(and(eq(bookSeriesBooks.projectId, project.id), eq(bookSeriesBooks.status, "active")));
    if (current && !value.bookId) {
      const error = current.seriesId === series.id
        ? "This book is already in this series. Review its goal in the book list."
        : "This book is already in another series. Choose a different book.";
      return { error, membershipConflict: true };
    }
    if (current ? current.seriesId !== series.id || current.id !== value.bookId : Boolean(value.bookId)) {
      return { error: "This book’s series changed. Refresh the page and try again." };
    }
    const [[settings], allCosts, [direct], [otherSeries]] = await Promise.all([
      tx.select({ currency: projectBudgetSettings.currency }).from(projectBudgetSettings).where(eq(projectBudgetSettings.projectId, project.id)),
      tx.select({ id: budgetItems.id, label: budgetItems.label, amount: budgetItems.amount, currency: budgetItems.currency, category: budgetItems.category })
        .from(budgetItems).where(and(eq(budgetItems.projectId, project.id), isNull(budgetItems.printRunId))).orderBy(asc(budgetItems.sortOrder), asc(budgetItems.id)),
      directProjectFunds(tx, project.id, series.currency),
      txProjectSeriesFunding(tx, project.id, series.currency, true),
    ]);
    const selected = new Set(value.lineIds);
    const costLines = allCosts.filter(line => selected.has(line.id));
    if (costLines.length !== selected.size) return { error: "A selected budget line changed. Refresh and review the goal." };
    const currency = settings?.currency ?? workspace.defaultCurrency;
    if (value.goalCents !== null && (currency !== series.currency || costLines.some(line => line.currency !== series.currency))) {
      return { error: `Set a goal in the series currency (${series.currency}). This book’s budget uses a different currency.` };
    }
    const costs = costLines.length ? costLines.reduce((sum, line) => sum + toCents(line.amount), 0) : value.estimatedCostCents;
    if (value.otherFundingCents > 0 && (!value.coverageNote || value.otherFundingCents > Math.max(0, toCents(direct?.total) + toCents(otherSeries?.total)))) {
      return { error: "Use funding already received for this work and add a short explanation." };
    }
    if (value.goalCents !== null && (!value.scope || costs === null || value.goalCents > costs - value.otherFundingCents)) {
      return { error: "Describe the work and keep the goal within the costs still to cover." };
    }
    const assigned = current ? await seriesBookAssigned(tx, current.id) : 0;
    if (assigned > (value.goalCents ?? 0)) return { error: "Review existing assignments before lowering this goal." };
    if (current && assigned > 0 && (current.scope !== value.scope || current.costLines.length !== costLines.length || current.costLines.some(line => !selected.has(line.id)))) {
      return { error: "Return the existing assignments before changing the work this goal covers." };
    }
    const changes = {
      scope: value.scope,
      costLines: costLines.map(({ id, label, amount, category }) => ({ id, label, amount, category })),
      estimatedCost: !costLines.length && costs !== null ? ledgerAmount(costs) : null,
      otherFunding: ledgerAmount(value.otherFundingCents),
      coverageNote: value.coverageNote || null,
      goal: value.goalCents === null ? null : ledgerAmount(value.goalCents),
    };
    const [saved] = current
      ? await tx.update(bookSeriesBooks).set(changes).where(eq(bookSeriesBooks.id, current.id)).returning({ id: bookSeriesBooks.id })
      : await tx.insert(bookSeriesBooks).values({ ...changes, seriesId: series.id, projectId: project.id }).returning({ id: bookSeriesBooks.id });
    await tx.insert(bookSeriesChanges).values({
      seriesId: series.id, bookId: saved.id, event: current ? "goal_changed" : "book_added",
      before: current ? { scope: current.scope, costLines: current.costLines, estimatedCost: current.estimatedCost, goal: current.goal, otherFunding: current.otherFunding, coverageNote: current.coverageNote } : null,
      after: changes, createdBy: session.user.id,
    });
    return { slug: project.slug, bookId: saved.id };
  });
  if (result.slug) revalidateBookSeries([value.seriesId], [result.slug]);
  return result;
}

export async function updateBookSeries(input: { seriesId: string; name: string; status: "open" | "closed" | "archived" }) {
  const session = await requireRole("manager");
  const result = z.object({ seriesId: uuid, name: seriesName, status: z.enum(["open", "closed", "archived"]) }).safeParse(input);
  if (!result.success) return { error: "Check the series name and try again." };
  const value = result.data;
  const saved = await db.transaction(async tx => {
    const series = await lockSeries(tx, value.seriesId);
    if (!series) return { error: "Book series not found." };
    if (value.status === "archived") {
      const gifts = await seriesGiftBalances(tx, series.id);
      if (series.status === "open" || gifts.reduce((sum, gift) => sum + gift.balanceCents, 0) !== 0) {
        return { error: "Close fundraising and resolve the remaining balance before archiving." };
      }
      const [pending] = await tx.select({ id: donations.id }).from(donations)
        .innerJoin(donationImports, eq(donationImports.id, donations.importId))
        .innerJoin(bookSeriesCampaigns, sql`${bookSeriesCampaigns.key}::jsonb = jsonb_build_array(
          ${donationImports.formatName},
          case when nullif(trim(${donations.campaignExternalId}), '') is null then 'label' else 'id' end,
          coalesce(nullif(trim(${donations.campaignExternalId}), ''), nullif(trim(${donations.campaign}), ''))
        )`).where(and(
          eq(bookSeriesCampaigns.seriesId, series.id), eq(donations.currency, series.currency),
          inArray(donations.reviewStatus, ["needs_review", "possible_duplicate"]),
        )).limit(1);
      if (pending) return { error: "Review the donations matched to this series before archiving." };
    }
    await tx.update(bookSeries).set({ name: value.name, status: value.status }).where(eq(bookSeries.id, series.id));
    await tx.insert(bookSeriesChanges).values({
      seriesId: series.id, event: "series_changed", before: { name: series.name, status: series.status },
      after: { name: value.name, status: value.status }, createdBy: session.user.id,
    });
    return {};
  });
  if (!saved.error) {
    revalidateBookSeries([value.seriesId]);
    revalidatePath("/projects/[slug]", "layout");
    revalidatePath("/donations");
  }
  return saved;
}

export async function removeSeriesBook(input: { seriesId: string; bookId: string; reason: string }) {
  const session = await requireRole("manager");
  const result = z.object({ seriesId: uuid, bookId: uuid, reason }).safeParse(input);
  if (!result.success) return { error: "Add a reason for changing the book’s membership." };
  const value = result.data;
  const saved = await db.transaction(async tx => {
    const series = await lockSeries(tx, value.seriesId);
    if (!series || series.status === "archived") return { error: "Reopen this series before changing the book list." };
    const [book] = await tx.select({ id: bookSeriesBooks.id, slug: projects.slug, goal: bookSeriesBooks.goal })
      .from(bookSeriesBooks).innerJoin(projects, eq(projects.id, bookSeriesBooks.projectId))
      .where(and(eq(bookSeriesBooks.id, value.bookId), eq(bookSeriesBooks.seriesId, series.id), eq(bookSeriesBooks.status, "active")));
    if (!book) return { error: "This book is no longer active in the series." };
    const assigned = await seriesBookAssigned(tx, book.id);
    const status = assigned > 0 ? "funded" : "removed";
    await tx.update(bookSeriesBooks).set({ status }).where(eq(bookSeriesBooks.id, book.id));
    await tx.insert(bookSeriesChanges).values({
      seriesId: series.id, bookId: book.id, event: "book_closed", before: { status: "active", goal: book.goal },
      after: { status, assigned: ledgerAmount(assigned) }, reason: value.reason, createdBy: session.user.id,
    });
    return { slug: book.slug };
  });
  if (saved.slug) revalidateBookSeries([value.seriesId], [saved.slug]);
  return saved;
}

const transferInput = z.object({
  seriesId: uuid, bookId: uuid, requestId: uuid, cents: amountCents.min(1),
  action: z.enum(["assign", "return"]), reason: reason.optional(),
});

export async function confirmSeriesTransfer(input: z.input<typeof transferInput>) {
  const result = transferInput.safeParse(input);
  if (!result.success) return { error: "Enter a valid amount and try again." };
  const value = result.data;
  const session = await requireDonationAdmin(`/book-series/${value.seriesId}`);
  const workspace = await getWorkspaceSettings();
  const saved = await db.transaction(async tx => {
    const series = await lockSeries(tx, value.seriesId);
    if (!series || series.status === "archived") return { error: "Reopen this series before moving funds." };
    const [book] = await tx.select({
      member: bookSeriesBooks, slug: projects.slug, projectStatus: projects.status,
      kind: projects.kind, currency: projectBudgetSettings.currency,
    }).from(bookSeriesBooks).innerJoin(projects, eq(projects.id, bookSeriesBooks.projectId))
      .leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, projects.id))
      .where(and(eq(bookSeriesBooks.id, value.bookId), eq(bookSeriesBooks.seriesId, series.id)));
    if (!book) return { error: "This book is no longer in the series." };
    const signed = value.action === "assign" ? value.cents : -value.cents;
    const [previous] = await tx.select().from(bookSeriesTransfers).where(eq(bookSeriesTransfers.id, value.requestId));
    if (previous) {
      return previous.bookId === book.member.id && toCents(previous.net) === signed
        ? { slug: book.slug } : { error: "This confirmation has already been used. Open a new review." };
    }
    const assigned = await seriesBookAssigned(tx, book.member.id);
    const costs = await tx.select({ id: budgetItems.id, amount: budgetItems.amount, spent: budgetItems.amountSpent, currency: budgetItems.currency })
      .from(budgetItems).where(and(eq(budgetItems.projectId, book.member.projectId), isNull(budgetItems.printRunId))).for("update");
    const selectedIds = new Set(book.member.costLines.map(line => line.id));
    const selectedCosts = costs.filter(line => selectedIds.has(line.id));
    let draws;
    if (value.action === "assign") {
      if (book.member.status !== "active" || book.projectStatus === "cancelled" || !isBookProjectKind(book.kind)) {
        return { error: "Choose an active book in this series." };
      }
      if ((book.currency ?? workspace.defaultCurrency) !== series.currency || selectedCosts.some(line => line.currency !== series.currency)) {
        return { error: "The series and book budget must use the same currency." };
      }
      if (!sameSeriesCosts(book.member.costLines, selectedCosts)) return { error: "Review this book’s goal before assigning funds. Its budget changed." };
      if (toCents(book.member.otherFunding) > 0) {
        const [[direct], [historical]] = await Promise.all([
          directProjectFunds(tx, book.member.projectId, series.currency),
          txProjectSeriesFunding(tx, book.member.projectId, series.currency, true),
        ]);
        if (toCents(book.member.otherFunding) > toCents(direct?.total) + toCents(historical?.total)) {
          return { error: "Review this book’s goal before assigning funds. Other funding changed." };
        }
      }
      if (book.member.goal === null || assigned + value.cents > toCents(book.member.goal)) {
        return { error: "The amount exceeds this book’s remaining goal. Refresh and review the goal." };
      }
      const gifts = await seriesGiftBalances(tx, series.id);
      draws = value.cents <= gifts.reduce((sum, gift) => sum + gift.balanceCents, 0) ? planSeriesDraw(value.cents, gifts) : null;
      if (!draws) return { error: "There is less money ready to assign now. Refresh and review the balance." };
    } else {
      if (!value.reason) return { error: "Add a reason for returning the funds." };
      const [budgetFunds] = await directProjectFunds(tx, book.member.projectId, series.currency);
      const [seriesFunds] = await txProjectSeriesFunding(tx, book.member.projectId, series.currency);
      const spent = (lines: typeof costs) => lines.filter(line => line.currency === series.currency).reduce((sum, line) => sum + toCents(line.spent), 0);
      const restrictedSpend = selectedIds.size ? spent(selectedCosts) : spent(costs);
      const netFunds = toCents(budgetFunds?.total) + toCents(seriesFunds?.total);
      const unused = seriesReturnLimit({
        assigned, scopedSpend: restrictedSpend, otherCoverage: Math.min(toCents(book.member.otherFunding), Math.max(0, netFunds - assigned)),
        netFunds, totalSpend: spent(costs),
      });
      if (value.cents > unused || (selectedIds.size && selectedCosts.length !== selectedIds.size)) {
        return { error: "Some funds may already be spent. Check this book’s costs and choose a smaller return." };
      }
      const sources = await seriesBookSources(tx, book.member.id);
      draws = planSeriesDraw(value.cents, sources.map(source => ({ id: source.id, balanceCents: toCents(source.net) })));
      if (!draws) return { error: "The book’s assignments changed. Refresh and review the available amount." };
      draws = draws.map(draw => ({ ...draw, cents: -draw.cents }));
    }
    await writeSeriesTransfer(tx, {
      id: value.requestId, bookId: book.member.id, netCents: signed, scope: book.member.scope,
      bookedOn: agendaToday(new Date(), workspace.timezone), draws, actorId: session.user.id, reason: value.reason,
    });
    return { slug: book.slug };
  });
  if (saved.slug) revalidateBookSeries([value.seriesId], [saved.slug]);
  return saved;
}

export async function removeSeriesCampaign(input: { seriesId: string; key: string }) {
  const result = z.object({ seriesId: uuid, key: z.string().min(1).max(2048) }).safeParse(input);
  if (!result.success) return { error: "Choose a campaign match to remove." };
  const { seriesId, key } = result.data;
  const session = await requireDonationAdmin(`/book-series/${seriesId}`);
  await db.transaction(async tx => {
    if (!await lockSeries(tx, seriesId)) return;
    const [removed] = await tx.delete(bookSeriesCampaigns).where(and(eq(bookSeriesCampaigns.seriesId, seriesId), eq(bookSeriesCampaigns.key, key)))
      .returning({ label: bookSeriesCampaigns.label });
    if (removed) await tx.insert(bookSeriesChanges).values({
      seriesId, event: "campaign_removed", before: { label: removed.label }, createdBy: session.user.id,
    });
  });
  revalidateBookSeries([seriesId]);
  revalidatePath("/donations");
  return {};
}
