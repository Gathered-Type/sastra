import { HandCoins } from "lucide-react";
import Link from "next/link";
import { z } from "zod";

import { PageHero, PageShell } from "@/components/cockpit";
import { DonationImportButton } from "@/components/donations/donation-import-button";
import { DonationsWorkspace } from "@/components/donations/donations-workspace";
import { requireDonationAdmin } from "@/lib/auth/guards";
import { getDonationWorkspace } from "@/lib/donations/queries";
import { buttonVariants } from "@/components/ui/button";
import { listSeriesAssignmentDonationIds } from "@/lib/book-series/queries";
import { toCents } from "@/lib/budget/reconcile-math";
import type { DonationWorkspaceDTO } from "@/lib/donations/types";

export const metadata = { title: "Donations" };
export const dynamic = "force-dynamic";

function filterSeriesDonations(data: DonationWorkspaceDTO, seriesId: string, assignmentIds: string[] | null) {
  const visibleIds = assignmentIds ? new Set(assignmentIds) : null;
  const rows = data.donations.filter(row => visibleIds ? visibleIds.has(row.id)
    : row.seriesSuggestion?.id === seriesId || row.seriesAllocations?.some(share => share.seriesId === seriesId));
  const review = rows.filter(row => row.reviewStatus === "needs_review" || row.reviewStatus === "possible_duplicate");
  const unallocated = rows.filter(row => (row.reviewStatus === "unallocated" || row.reviewStatus === "partially_allocated") && toCents(row.unallocatedAmount));
  const posted = rows.map(row => (row.seriesAllocations ?? []).filter(share => share.seriesId === seriesId)
    .reduce((sum, share) => sum + toCents(share.amount), 0)).filter(Boolean);
  const amount = (cents: number) => (cents / 100).toFixed(2);
  return { ...data, donations: rows, summary: {
    currency: data.summary.currency,
    needsReviewCount: review.length, needsReviewAmount: amount(review.reduce((sum, row) => sum + toCents(row.amount), 0)),
    unallocatedCount: unallocated.length, unallocatedAmount: amount(unallocated.reduce((sum, row) => sum + toCents(row.unallocatedAmount), 0)),
    postedCount: posted.length, postedAmount: amount(posted.reduce((sum, value) => sum + value, 0)),
  } };
}

export default async function DonationsPage({ searchParams }: { searchParams: Promise<{ series?: string; assignment?: string }> }) {
  const query = await searchParams;
  const seriesId = z.string().uuid().safeParse(query.series).data;
  const assignment = seriesId ? z.string().uuid().safeParse(query.assignment).data : undefined;
  await requireDonationAdmin(seriesId ? `/donations?series=${seriesId}${assignment ? `&assignment=${assignment}` : ""}` : undefined);
  const [data, assignmentIds] = await Promise.all([
    getDonationWorkspace(),
    seriesId && assignment ? listSeriesAssignmentDonationIds(seriesId, assignment) : null,
  ]);
  const series = data.series?.find(item => item.id === seriesId);
  const filtered = series ? filterSeriesDonations(data, series.id, assignmentIds) : data;

  return (
    <PageShell>
      <PageHero
        eyebrow="Finance · Received funding"
        icon={<HandCoins className="size-5" />}
        title="Donations"
        description={series ? (assignment ? `Source donations for this assignment in ${series.name}.` : `Showing donations for ${series.name}.`) : "Import donations, review matches, and post funds to their destination."}
        actions={<>
          {series ? <Link href="/donations" className={buttonVariants({ variant: "outline" })}>All donations</Link> : null}
          <DonationImportButton />
        </>}
      />
      <DonationsWorkspace
        key={`${data.imports[0]?.id ?? "empty-donation-ledger"}-${assignment ?? series?.id ?? "all"}`}
        data={filtered}
        preferPosted={Boolean(assignment || (series && filtered.summary.postedCount))}
      />
    </PageShell>
  );
}
