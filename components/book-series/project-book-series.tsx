import Link from "next/link";
import { ArrowUpRight, BookOpen } from "lucide-react";

import { CreateSeriesDialog } from "@/components/book-series/create-series-dialog";
import { buttonVariants } from "@/components/ui/button";
import { formatSeriesMoney } from "@/lib/book-series/model";
import type { getProjectSeriesMembership, listSeriesChoices, SeriesProjectTransfer } from "@/lib/book-series/queries";
import { toCents } from "@/lib/budget/reconcile-math";
import { formatDate } from "@/lib/format";

export function ProjectBookSeries({ project, membership, choices }: {
  project: { id: string; title: string };
  membership: Awaited<ReturnType<typeof getProjectSeriesMembership>> | null;
  choices: Awaited<ReturnType<typeof listSeriesChoices>>;
}) {
  const money = (value: number) => formatSeriesMoney(value, membership?.currency ?? choices[0]?.currency ?? "");
  return <section className="rounded-xl border bg-card p-4" aria-labelledby="project-series-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-2.5">
        <BookOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold" id="project-series-heading">Book series</h2>
          {membership ? <Link href={`/book-series/${membership.seriesId}`} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-primary hover:underline">
            <span className="min-w-0 wrap-anywhere">{membership.name}</span> <ArrowUpRight className="size-3.5 shrink-0" />
          </Link> : <p className="mt-1 text-sm text-muted-foreground">Add this book to a shared fundraising goal.</p>}
        </div>
      </div>
      {!membership ? <details className="w-full sm:w-auto">
        <summary className="w-fit cursor-pointer rounded-lg border px-3 py-2.5 text-sm font-medium">Add to series</summary>
        <div className="mt-2 grid gap-2 rounded-lg border p-2">
          {choices.length ? <ul className="max-h-52 divide-y overflow-y-auto">{choices.map(series => <li key={series.id}>
            <Link className="inline-flex min-h-11 items-center px-2 text-sm text-primary hover:underline" href={`/book-series/${series.id}?book=${project.id}`}>{series.name}</Link>
          </li>)}</ul> : null}
          <CreateSeriesDialog project={project} secondary />
        </div>
      </details> : null}
    </div>
    {membership ? <>
      {membership.scope ? <p className="mb-3 text-sm text-muted-foreground">{membership.scope}</p> : null}
      <dl className="grid grid-cols-3 gap-3 border-t pt-3 text-sm tabular-nums">
        <div><dt className="text-xs text-muted-foreground">Series goal for this book</dt><dd className="mt-1 font-medium">{membership.goal === null ? "Goal needed" : money(toCents(membership.goal))}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Assigned from series</dt><dd className="mt-1 font-medium">{money(toCents(membership.assigned))}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Needs assignment</dt><dd className="mt-1 font-medium">{membership.goal === null ? "—" : money(Math.max(0, toCents(membership.goal) - toCents(membership.assigned)))}</dd></div>
      </dl>
    </> : null}
  </section>;
}

export function ProjectSeriesTransfers({ transfers, canOpenSeries }: { transfers: SeriesProjectTransfer[]; canOpenSeries: boolean }) {
  if (!transfers.length) return null;
  return <section className="rounded-xl border bg-card p-4" aria-labelledby="series-funds-transfers">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="series-funds-transfers" className="text-sm font-semibold">Series funds</h3>
    </div>
    <ul className="mt-2 divide-y border-t">
      {transfers.map(transfer => {
        const net = toCents(transfer.net);
        const label = `${net > 0 ? "From" : "Adjustment from"} ${transfer.seriesName}`;
        return <li key={transfer.id} className="flex flex-wrap items-start justify-between gap-2 pt-3 pb-2 text-sm">
          <div className="min-w-0">
            {canOpenSeries ? <Link className={buttonVariants({ variant: "link", size: "sm", className: "h-auto min-h-0 px-0 text-left" })} href={`/book-series/${transfer.seriesId}`}>{label}</Link> : <p className="font-medium">{label}</p>}
            <p className="text-xs text-muted-foreground">{formatDate(transfer.bookedOn)}{transfer.scope ? ` · ${transfer.scope}` : ""}</p>
          </div>
          <span className="font-semibold tabular-nums">{formatSeriesMoney(net, transfer.currency)}</span>
        </li>;
      })}
    </ul>
  </section>;
}
