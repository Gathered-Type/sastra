import { notFound } from "next/navigation";
import { z } from "zod";

import { BookSeriesDetail } from "@/components/book-series/book-series-detail";
import { isAdminAssured } from "@/lib/auth/assurance";
import { requireRole } from "@/lib/auth/guards";
import { can } from "@/lib/auth/policy";
import { reviewSeriesBookCosts } from "@/lib/book-series/actions";
import { listSeriesBookChoices, listSeriesCampaigns, loadBookSeries } from "@/lib/book-series/queries";

export const metadata = { title: "Book series funding" };

export default async function BookSeriesDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ book?: string }>;
}) {
  const [{ id }, query, session] = await Promise.all([params, searchParams, requireRole("manager")]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const isAdmin = can(session.user, "donations.manage");
  const [series, assured] = await Promise.all([loadBookSeries(id), isAdmin ? isAdminAssured(session.user.id) : false]);
  if (!series) notFound();
  const bookId = z.string().uuid().safeParse(query.book).data;
  const [choices, campaigns, initialCosts] = await Promise.all([
    series.status === "archived" ? [] : listSeriesBookChoices(series.currency),
    assured ? listSeriesCampaigns(id) : [],
    bookId && series.status !== "archived" ? reviewSeriesBookCosts({ seriesId: id, projectId: bookId }) : null,
  ]);
  const suggestedBook = choices.some(book => book.id === bookId && !book.membership) ? bookId : undefined;
  return <BookSeriesDetail series={series} choices={choices} campaigns={campaigns} isAdmin={isAdmin} assured={assured}
    suggestedBook={suggestedBook} suggestedCosts={initialCosts?.costs ? initialCosts : undefined} />;
}
