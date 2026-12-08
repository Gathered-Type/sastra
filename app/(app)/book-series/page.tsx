import Link from "next/link";
import { ArrowLeft, BookOpen } from "lucide-react";

import { CreateSeriesDialog } from "@/components/book-series/create-series-dialog";
import { PageHero, PageShell } from "@/components/cockpit";
import { Badge } from "@/components/ui/badge";
import { formatSeriesMoney } from "@/lib/book-series/model";
import { listBookSeries } from "@/lib/book-series/queries";

export const metadata = { title: "Book series" };

export default async function BookSeriesPage() {
  const series = await listBookSeries();
  const current = series.filter(item => item.status !== "archived");
  const archived = series.filter(item => item.status === "archived");

  return <PageShell>
    <Link href="/projects" className="inline-flex min-h-10 w-fit items-center gap-2 text-sm font-medium text-primary hover:underline"><ArrowLeft className="size-4" />Projects</Link>
    <PageHero title="Book series" icon={<BookOpen className="size-5" />} description="Raise funds together and assign them to each book’s budget." actions={<CreateSeriesDialog />} />
    {current.length ? <ul className="divide-y rounded-xl border bg-card px-4 sm:px-5">
      {current.map(item => {
        const { totals } = item;
        const money = (value: number) => formatSeriesMoney(value, item.currency);
        return <li key={item.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2">
              <Link href={`/book-series/${item.id}`} className="inline-flex min-h-11 items-center text-base font-semibold text-primary wrap-anywhere hover:underline">{item.name}</Link>
              {item.status === "closed" ? <Badge variant="outline">Fundraising closed</Badge> : null}
            </div>
            <p className="text-sm text-muted-foreground">{totals.bookCount} {totals.bookCount === 1 ? "book" : "books"}{totals.missingGoals ? ` · ${totals.missingGoals} without a goal` : ""}</p>
          </div>
          <dl className="grid grid-cols-2 gap-x-6 text-sm sm:min-w-64">
            <div><dt className="text-xs text-muted-foreground">{item.status === "closed" ? "Net raised" : totals.missingGoals ? "To raise for known goals" : "Still to raise"}</dt><dd className="mt-1 font-semibold tabular-nums">{item.status === "closed" ? money(totals.netCents) : (totals.bookCount === 0 || totals.missingGoals === totals.bookCount) ? "Goal needed" : money(totals.stillToRaiseCents)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{totals.readyCents < 0 ? "Series shortfall" : "Ready to assign"}</dt><dd className="mt-1 font-semibold tabular-nums">{money(Math.abs(totals.readyCents))}</dd></div>
          </dl>
        </li>;
      })}
    </ul> : <div className="rounded-xl border bg-card px-4 py-10 text-center">
      <h2 className="text-base font-semibold">No active book series</h2>
      <p className="mx-auto mt-1 max-w-prose text-sm text-muted-foreground">Create a series to add books and set a goal for the work you want to fund.</p>
    </div>}
    {archived.length ? <details className="rounded-xl border bg-card px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium">Archived series ({archived.length})</summary>
      <ul className="mt-2 divide-y">{archived.map(item => <li key={item.id}><Link className="inline-flex min-h-11 items-center text-sm text-primary hover:underline" href={`/book-series/${item.id}`}>{item.name}</Link></li>)}</ul>
    </details> : null}
  </PageShell>;
}
