import "server-only";

import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { toCents } from "@/lib/budget/reconcile-math";
import { bookSeries, bookSeriesCampaigns, bookSeriesChanges, bookSeriesGifts, donationImports, projects } from "@/lib/db/schema";
import { ledgerAmount, seriesGiftBalances, sourceBooks, writeSeriesTransfer, type SeriesTransaction } from "./ledger";
import { campaignKey, planSeriesRefund } from "./model";

const cents = z.number().int().min(-99_999_999_999_999).max(99_999_999_999_999);
export const seriesDonationInput = z.object({
  seriesId: z.string().uuid(), grossCents: cents.refine(value => value !== 0), netCents: cents,
  refundOfId: z.string().uuid().nullish(), rememberCampaign: z.boolean().optional(),
  refundPreview: z.array(z.object({ id: z.string().uuid(), cents })).max(1000).optional(),
  refundShortfallCents: cents.optional(),
});
type SeriesInput = z.infer<typeof seriesDonationInput>;
type Donation = { id: string; importId: string; currency: string; donationDate: string; campaign: string | null; campaignExternalId: string | null };

export async function prepareSeriesDonationPosting(tx: SeriesTransaction, donation: Donation, input: SeriesInput[] | undefined) {
  const old = await tx.select({ gift: bookSeriesGifts, title: bookSeries.name }).from(bookSeriesGifts)
    .innerJoin(bookSeries, eq(bookSeries.id, bookSeriesGifts.seriesId))
    .where(and(eq(bookSeriesGifts.donationId, donation.id), isNull(bookSeriesGifts.voidedAt)));
  const scopes: SeriesInput[] = input ?? old.map(({ gift }) => ({
    seriesId: gift.seriesId, grossCents: toCents(gift.gross), netCents: toCents(gift.net), refundOfId: gift.refundOfId,
  }));
  const ids = [...new Set([...old.map(row => row.gift.seriesId), ...scopes.map(row => row.seriesId)])];
  const funds = ids.length ? await tx.select().from(bookSeries).where(inArray(bookSeries.id, ids)).orderBy(asc(bookSeries.id)).for("update") : [];
  const byId = new Map(funds.map(fund => [fund.id, fund]));
  if (funds.length !== ids.length) return { error: "One of the selected series no longer exists." };
  if (new Set(scopes.map(row => row.seriesId)).size !== scopes.length) return { error: "Use one allocation per series." };

  const same = (gift: typeof bookSeriesGifts.$inferSelect, row: SeriesInput) =>
    gift.seriesId === row.seriesId && toCents(gift.gross) === row.grossCents
    && toCents(gift.net) === row.netCents && gift.refundOfId === (row.refundOfId ?? null);
  const removed = old.filter(({ gift }) => !scopes.some(row => same(gift, row)));
  for (const { gift } of removed) {
    if (gift.refundOfId) return { error: "This posted refund has linked adjustments. Keep its series allocation when editing." };
    if (byId.get(gift.seriesId)?.status === "archived") return { error: "Reopen the series before changing this allocation." };
    const balance = (await seriesGiftBalances(tx, gift.seriesId)).find(row => row.id === gift.id);
    if (balance?.drawnCents || balance?.grossCents !== toCents(gift.gross)) {
      return { error: "This donation has assignments or refunds. Review those amounts in the series before changing its destination." };
    }
  }
  const pending: { id: string; row: SeriesInput; recover: { id: string; scope: string; slug: string; cents: number }[] }[] = [];
  for (const row of scopes) {
    const series = byId.get(row.seriesId)!;
    if (series.currency !== donation.currency) return { error: "The donation and series must use the same currency." };
    if (row.grossCents > 0 ? row.netCents < 0 || row.netCents > row.grossCents : row.netCents > 0 || row.netCents < row.grossCents) {
      return { error: "Review the gross and net amounts for the series." };
    }
    if (old.some(({ gift }) => same(gift, row))) continue;
    if (series.status === "archived") return { error: "Reopen the series before posting this donation." };
    const recover: (typeof pending)[number]["recover"] = [];
    if (row.grossCents < 0) {
      const balances = await seriesGiftBalances(tx, row.seriesId);
      const original = balances.find(gift => gift.id === row.refundOfId);
      if (!original) {
        return { error: "Choose the original series donation and check its remaining gross and net amounts." };
      }
      const allocated = original.drawnCents ? await sourceBooks(tx, original.id) : [];
      const refund = planSeriesRefund({
        ...original, availableCents: original.balanceCents,
        books: allocated.map(book => ({ id: book.id, balanceCents: toCents(book.net) })),
      }, -row.grossCents, -row.netCents);
      if (!refund) return { error: "Check the amounts left on the original donation." };
      if (refund.draws.length) {
        const books = new Map(allocated.map(book => [book.id, book]));
        const projectRows = await tx.select({ id: projects.id, slug: projects.slug }).from(projects)
          .where(inArray(projects.id, refund.draws.map(draw => books.get(draw.id)!.projectId)));
        const slugs = new Map(projectRows.map(project => [project.id, project.slug]));
        for (const draw of refund.draws) {
          const book = books.get(draw.id)!;
          recover.push({ ...draw, slug: slugs.get(book.projectId)!, scope: book.scope });
        }
      }
      const reviewed = row.refundPreview ?? [];
      if (reviewed.length !== recover.length || recover.some((draw, index) => reviewed[index]?.id !== draw.id || reviewed[index]?.cents !== draw.cents)
        || (row.refundShortfallCents ?? 0) !== refund.shortfallCents) {
        return { error: "The refund would change different book amounts now. Refresh and review it again." };
      }
    } else if (row.refundOfId) {
      return { error: "An original donation is only needed for a refund." };
    }
    pending.push({ id: randomUUID(), row, recover });
  }
  const mapping = input?.find(row => row.rememberCampaign);
  let campaign: { key: string; label: string; seriesId: string } | null = null;
  if (mapping) {
    const [source] = await tx.select({ name: donationImports.formatName }).from(donationImports).where(eq(donationImports.id, donation.importId));
    const key = campaignKey(source?.name ?? null, donation.campaignExternalId, donation.campaign);
    if (!key || input?.length !== 1 || mapping.grossCents <= 0) return { error: "Choose one series and an exact imported campaign to save its match." };
    const [existing] = await tx.select().from(bookSeriesCampaigns).where(eq(bookSeriesCampaigns.key, key));
    if (existing && existing.seriesId !== mapping.seriesId) return { error: "This campaign already matches another series. Remove that match first." };
    if (!existing) campaign = { key, seriesId: mapping.seriesId, label: donation.campaign || donation.campaignExternalId! };
  }
  return {
    old, scopes, byId, removed, pending, campaign, ids,
    affectedSlugs: pending.flatMap(row => row.recover.map(book => book.slug)),
  };
}

export async function writeSeriesDonationPosting(
  tx: SeriesTransaction,
  plan: Exclude<Awaited<ReturnType<typeof prepareSeriesDonationPosting>>, { error: string }>,
  donation: Donation,
  actorId: string,
) {
  if (plan.removed.length) {
    await tx.update(bookSeriesGifts).set({ voidedAt: new Date() })
      .where(inArray(bookSeriesGifts.id, plan.removed.map(({ gift }) => gift.id)));
  }
  for (const { id, row, recover } of plan.pending) {
    await tx.insert(bookSeriesGifts).values({
      id, seriesId: row.seriesId, donationId: donation.id, donationDate: donation.donationDate,
      gross: ledgerAmount(row.grossCents), net: ledgerAmount(row.netCents), refundOfId: row.refundOfId,
    });
    for (const book of recover) {
      await writeSeriesTransfer(tx, {
        bookId: book.id, scope: book.scope, netCents: -book.cents, bookedOn: donation.donationDate,
        reason: "Donation refund", refundId: id, actorId,
        draws: [{ id: row.refundOfId!, cents: -book.cents }],
      });
    }
  }
  if (plan.campaign) {
    // An admin confirming another donation can save the same mapping. Preserve
    // the first owner and abort this transaction if the destinations conflict.
    const [saved] = await tx.insert(bookSeriesCampaigns).values({ ...plan.campaign, createdBy: actorId })
      .onConflictDoNothing().returning({ key: bookSeriesCampaigns.key });
    if (saved) {
      await tx.insert(bookSeriesChanges).values({
        seriesId: plan.campaign.seriesId, event: "campaign_saved", after: { label: plan.campaign.label }, createdBy: actorId,
      });
    } else {
      const [existing] = await tx.select().from(bookSeriesCampaigns).where(eq(bookSeriesCampaigns.key, plan.campaign.key));
      if (existing?.seriesId !== plan.campaign.seriesId) throw new CampaignMatchConflict();
    }
  }
}

export class CampaignMatchConflict extends Error {}
