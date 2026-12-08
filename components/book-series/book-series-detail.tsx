"use client";

import { useRef, useState, useTransition, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, BookOpen, Check, Ellipsis, Plus, Settings2 } from "lucide-react";
import { toast } from "sonner";

import { PageHero, PageShell } from "@/components/cockpit";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Meter, MeterIndicator, MeterTrack } from "@/components/ui/meter";
import { Textarea } from "@/components/ui/textarea";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { toCents } from "@/lib/budget/reconcile-math";
import { removeSeriesBook, removeSeriesCampaign, saveSeriesBookPlan, updateBookSeries } from "@/lib/book-series/actions";
import { formatSeriesMoney, summarizeBookSeries } from "@/lib/book-series/model";
import type { SeriesBook, SeriesBookChoice, SeriesDetail } from "@/lib/book-series/queries";
import { confirmDialog } from "@/lib/dialog-requests";
import { formatDate } from "@/lib/format";
import { isBookProjectKind } from "@/lib/projects/print-funding";
import { SeriesBookPlan, type SeriesPlanInput, type SeriesPlanCosts } from "./series-book-plan";
import { SeriesTransferDialog } from "./series-transfer-dialog";

type Controls = { kind: "assign" | "return"; bookId: string; requestId: string } | { kind: "plan"; bookId?: string; projectId?: string }
  | { kind: "remove"; bookId: string } | { kind: "settings" };
type DisplayBook = Pick<SeriesBook, "id" | "projectId" | "title" | "slug" | "scope" | "status" | "goalCents" | "assignedCents" | "needsAssignmentCents" | "costChanged" | "currencyMatches" | "coverageChanged" | "otherReceivedCents" | "otherFunding" | "returnLimitCents" | "projectStatus" | "kind">;
type BookEdit = DisplayBook;

const seriesStatus = { open: "Fundraising open", closed: "Fundraising closed", archived: "Archived" };
const historyLabels: Record<string, string> = { book_added: "Book added", goal_changed: "Goal changed", book_closed: "Book funding closed", series_created: "Series created", series_changed: "Series settings changed" };

function applyBookEdit(current: DisplayBook[], edit: BookEdit) {
  if (edit.status === "removed") return current.filter(book => book.id !== edit.id);
  const match = current.find(book => book.id === edit.id || (book.status === "active" && edit.projectId === book.projectId));
  return match ? current.map(book => book.id === match.id ? { ...edit, id: match.id } : book) : [...current, edit];
}

export function BookSeriesDetail({ series, choices, suggestedBook, suggestedCosts, isAdmin, assured, campaigns }: {
  series: SeriesDetail;
  choices: SeriesBookChoice[];
  suggestedBook?: string;
  suggestedCosts?: SeriesPlanCosts;
  isAdmin: boolean;
  assured: boolean;
  campaigns: { key: string; label: string }[];
}) {
  const router = useRouter();
  const [controls, setControls] = useState<Controls | null>(suggestedBook ? { kind: "plan", projectId: suggestedBook } : null);
  const [returnFocus, setReturnFocus] = useState<HTMLButtonElement | null>(null);
  const booksHeading = useRef<HTMLHeadingElement>(null);
  const bookMenus = useRef(new Map<string, HTMLButtonElement>());
  const [error, setError] = useState("");
  const [membershipReason, setMembershipReason] = useState("");
  const [seriesName, setSeriesName] = useState(series.name);
  const [status, setStatus] = useState(series.status);
  const [campaignPending, startCampaign] = useTransition();
  const planning = useOptimisticAction<DisplayBook[], BookEdit>({ state: series.books, update: applyBookEdit });
  const settings = useOptimisticAction({
    state: series,
    update: (current: SeriesDetail, edit: { name: string; status: SeriesDetail["status"] }) => ({ ...current, ...edit }),
  });
  const activeBooks = planning.state.filter(book => book.status === "active").map(book => {
    const unavailable = book.projectStatus === "cancelled" || !isBookProjectKind(book.kind);
    const needsReview = unavailable || !book.currencyMatches || book.costChanged || book.coverageChanged;
    return { book, unavailable, needsReview, fullyFunded: !needsReview && book.needsAssignmentCents === 0 };
  });
  const historyBooks = planning.state.filter(book => book.status === "funded");
  const current = settings.state;
  const totals = summarizeBookSeries({ grossCents: series.totals.grossCents, netCents: series.totals.netCents, books: planning.state });
  const canEdit = current.status !== "archived";
  const canAssign = isAdmin && canEdit;
  const hasKnownGoal = totals.bookCount > totals.missingGoals || totals.goalCents > 0;
  const goalsNeedReview = activeBooks.some(({ book, needsReview }) => book.goalCents !== null && needsReview);
  const goalsAreCurrent = hasKnownGoal && !totals.missingGoals && !goalsNeedReview;
  const fullyFundedCount = activeBooks.filter(book => book.fullyFunded).length;
  const surplusCents = goalsAreCurrent ? totals.surplusCents : 0;
  const showExpansionAction = canEdit && surplusCents > 0;
  const hasAvailableBook = choices.some(book => !book.membership);
  const assignable = series.books.filter(book => book.status === "active" && (book.needsAssignmentCents ?? 0) > 0
    && book.currencyMatches && !book.costChanged && !book.coverageChanged && book.projectStatus !== "cancelled" && isBookProjectKind(book.kind));
  const assignableIds = new Set(assignable.map(book => book.id));
  const hasAssignment = assignable.length > 0 && totals.readyCents > 0;
  const money = (cents: number) => formatSeriesMoney(cents, current.currency);
  const controlsBookId = controls && "bookId" in controls ? controls.bookId : undefined;
  const controlsBook = series.books.find(book => book.id === controlsBookId);
  const barTotal = totals.goalCents + surplusCents;
  const assignedToGoal = Math.max(0, Math.min(totals.goalCents, totals.assignedCents));
  const readyForGoal = Math.max(0, Math.min(totals.goalCents - assignedToGoal, totals.readyCents - surplusCents));

  function showControls(next: Controls, trigger: HTMLButtonElement | null) {
    if ((next.kind === "assign" || next.kind === "return") && !assured) {
      router.push(`/security-check?next=${encodeURIComponent(`/book-series/${series.id}`)}`);
      return;
    }
    setReturnFocus(trigger);
    setControls(next);
    setError("");
    setMembershipReason("");
    setSeriesName(current.name);
    setStatus(current.status);
  }

  function open(event: MouseEvent<HTMLButtonElement>, next: Controls) {
    showControls(next, event.currentTarget);
  }

  function openTransfer(event: MouseEvent<HTMLButtonElement>, kind: "assign" | "return", bookId: string) {
    open(event, { kind, bookId, requestId: crypto.randomUUID() });
  }

  function savePlan(input: SeriesPlanInput) {
    const existing = planning.state.find(book => book.id === input.bookId);
    const candidate = choices.find(book => book.id === input.projectId && !book.membership);
    const book = existing ?? (candidate ? {
      ...candidate, id: input.projectId, projectId: input.projectId, projectStatus: "planning" as const, kind: "book" as const,
      status: "active" as const, scope: "", assignedCents: 0, goalCents: null, needsAssignmentCents: null,
      costChanged: false, coverageChanged: false, otherFunding: "0.00", otherReceivedCents: 0, returnLimitCents: 0,
    } : undefined);
    if (!book) return;
    setError("");
    planning.run({
      ...book, scope: input.scope, costChanged: false, coverageChanged: false, goalCents: input.goalCents,
      otherFunding: (input.otherFundingCents / 100).toFixed(2),
      needsAssignmentCents: input.goalCents === null ? null : Math.max(0, input.goalCents - book.assignedCents),
    }, async () => {
      const result = await saveSeriesBookPlan(input);
      if (result.membershipConflict) router.refresh();
      return result;
    }, {
      onSuccess: () => {
        setControls(null);
        toast.success(existing ? "Series goal saved." : "Book added to the series.");
      },
      onError: setError,
      reconcile: (result, rows) => rows.map(row => row.id === book.id && result.bookId ? { ...row, id: result.bookId } : row),
    });
  }

  function closeBook() {
    if (!controlsBook || membershipReason.trim().length < 3) return;
    const nextStatus = controlsBook.assignedCents > 0 ? "funded" : "removed";
    const edit = { ...controlsBook, status: nextStatus } satisfies DisplayBook;
    setError("");
    planning.run(edit, () => removeSeriesBook({ seriesId: current.id, bookId: controlsBook.id, reason: membershipReason }), {
      onSuccess: () => { setControls(null); toast.success(nextStatus === "funded" ? "Book funding closed." : "Book removed from the series."); },
      onError: setError,
    });
  }

  return <PageShell>
    <Link href="/book-series" className="inline-flex min-h-10 w-fit items-center gap-2 text-sm font-medium text-primary hover:underline">
      <ArrowLeft className="size-4" /> Book series
    </Link>
    <PageHero icon={<BookOpen className="size-5" />} title={<span className="wrap-anywhere">{current.name}</span>}
      description={seriesStatus[current.status]}
      actions={<Button variant="outline" onClick={event => open(event, { kind: "settings" })}><Settings2 className="size-4" />Series settings</Button>} />

    <section aria-labelledby="series-funding" className="@container/series-funding grid gap-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="series-funding" className="text-base font-semibold">Series funding</h2>
        <div className="flex flex-wrap items-center gap-2">
          {canAssign && (!showExpansionAction || hasAssignment) ? (
            <Button variant={showExpansionAction ? "outline" : "default"} disabled={!hasAssignment}
              onClick={event => openTransfer(event, "assign", assignable.length === 1 ? assignable[0].id : "")}>Assign funds</Button>
          ) : null}
          {showExpansionAction ? (
            hasAvailableBook ? <Button disabled={planning.pending} onClick={event => open(event, { kind: "plan" })}><Plus aria-hidden className="size-4" />Add book</Button>
              : <Link href="/projects/new" className={buttonVariants()}><Plus aria-hidden className="size-4" />Create book project</Link>
          ) : null}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm @[26rem]/series-funding:grid-cols-3 @[26rem]/series-funding:gap-x-6">
        <div className="col-span-2 @[26rem]/series-funding:col-span-1">
          {surplusCents > 0 ? <>
            <dt className="text-muted-foreground">{canEdit ? "Available for more books" : "Raised above goal"}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums wrap-anywhere">{money(surplusCents)}</dd>
            {canEdit ? <dd className="mt-0.5 flex items-center gap-1.5"><span aria-hidden className="size-2 shrink-0 rounded-sm bg-success/45" />Raised above the current goal</dd> : null}
          </> : <>
            <dt className="text-muted-foreground">{current.status === "open" ? "Still to raise" : "Funding gap"}</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums wrap-anywhere">
              {hasKnownGoal || totals.readyCents < 0 ? money(totals.stillToRaiseCents) : "—"}
            </dd>
            {goalsAreCurrent && totals.stillToRaiseCents === 0 ? (
              <dd className="mt-0.5 flex items-center gap-1.5"><Check aria-hidden className="size-4 shrink-0 text-success" />Goal reached</dd>
            ) : null}
          </>}
        </div>
        <div>
          <dt className="text-muted-foreground">Net raised</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums wrap-anywhere">{money(totals.netCents)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{totals.missingGoals && hasKnownGoal ? "Known goal" : "Series goal"} · {current.currency}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums wrap-anywhere">{hasKnownGoal ? money(totals.goalCents) : "—"}</dd>
        </div>
      </dl>
      <div className="grid gap-3">
        {barTotal > 0 ? <div aria-hidden className="flex h-2.5 overflow-hidden rounded-full bg-muted">
          <span className="bg-success" style={{ width: `${assignedToGoal / barTotal * 100}%` }} />
          <span className="bg-primary/55" style={{ width: `${readyForGoal / barTotal * 100}%` }} />
          {surplusCents > 0 ? <span className="bg-success/45" style={{ width: `${surplusCents / barTotal * 100}%` }} /> : null}
        </div> : null}
        <dl className="flex flex-wrap gap-x-6 gap-y-3 text-sm">
          <div>
            <dt className="flex items-center gap-1.5 text-muted-foreground"><span aria-hidden className="size-2 rounded-sm bg-success" />Assigned to books</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{money(totals.assignedCents)}</dd>
          </div>
          {surplusCents === 0 || readyForGoal > 0 ? <div>
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span aria-hidden className={totals.readyCents < 0 ? "size-2 rounded-sm bg-destructive" : "size-2 rounded-sm bg-primary/55"} />
              {totals.readyCents < 0 ? "Series shortfall" : surplusCents > 0 ? "Ready for current goals" : "Ready to assign"}
            </dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{money(surplusCents > 0 ? readyForGoal : Math.abs(totals.readyCents))}</dd>
          </div> : null}
          {hasKnownGoal ? <div>
            <dt className="text-muted-foreground">Needs assignment</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">{money(totals.needsAssignmentCents)}</dd>
          </div> : null}
        </dl>
        {!isAdmin && canEdit && totals.readyCents > 0 ? <p className="text-sm text-muted-foreground">An admin can assign these funds.</p> : null}
        {totals.missingGoals ? <p className="text-sm text-muted-foreground">{totals.missingGoals} {totals.missingGoals === 1 ? "book needs a goal." : "books need a goal."}</p> : null}
        {goalsNeedReview ? <p className="text-sm text-warning-text">Review the flagged book goals to confirm the funding totals.</p> : null}
        {goalsAreCurrent && totals.stillToRaiseCents === 0 && totals.needsAssignmentCents > 0 ? (
          <p className="text-sm text-muted-foreground">The series fund can cover the remaining book goals.</p>
        ) : null}
      </div>
      {!series.matchesWorkspaceCurrency ? <p className="text-sm text-warning-text">New imports use the workspace currency. Review the currency before posting donations to this series.</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <div className="flex gap-1"><dt>Donations</dt><dd className="font-medium tabular-nums">{money(totals.grossCents)}</dd></div>
          <div className="flex gap-1"><dt>Deductions</dt><dd className="font-medium tabular-nums">{money(totals.deductionsCents)}</dd></div>
        </dl>
        {isAdmin ? <Link href={`/donations?series=${current.id}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline">Open in Donations <ArrowUpRight className="size-4" /></Link> : null}
      </div>
    </section>

    <section className="@container/book-series grid gap-3 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="series-books">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="series-books" ref={booksHeading} tabIndex={-1} className="text-base font-semibold">Books</h2>
          {activeBooks.length ? <p className="text-sm text-muted-foreground">{fullyFundedCount} of {activeBooks.length} fully funded</p> : null}
        </div>
        {canEdit && !showExpansionAction ? <Button variant="outline" disabled={!hasAvailableBook || planning.pending} onClick={event => open(event, { kind: "plan" })}><Plus aria-hidden className="size-4" />Add book</Button> : null}
      </div>
      {!activeBooks.length ? <p className="py-3 text-sm text-muted-foreground">{hasAvailableBook ? "Add a book project and choose the work this series will cover." : "Create a book project or make one available to add to this series."}</p> : (
        <ul className="divide-y border-y">
          {activeBooks.map(({ book, unavailable, fullyFunded }) => <li className="grid items-start gap-x-6 gap-y-3 py-3 @[54rem]/book-series:grid-cols-[minmax(12rem,1.35fr)_minmax(24rem,1fr)_auto] @[54rem]/book-series:items-center" key={book.id}>
            <div className="min-w-0">
              <Link href={`/projects/${book.slug}/budget?run=main`} className="inline-flex min-h-8 items-center font-medium text-primary wrap-anywhere hover:underline">{book.title}</Link>
              <p className="text-sm text-muted-foreground wrap-anywhere">{book.scope || "Work to be set"}</p>
              {unavailable ? <p className="mt-1 text-xs text-warning-text">Review this book’s membership. The project can no longer receive assignments.</p>
                : !book.currencyMatches ? <p className="mt-1 text-xs text-warning-text">Different budget currency</p>
                : book.costChanged || book.coverageChanged ? <p className="mt-1 text-xs text-warning-text">Goal needs review</p>
                : book.goalCents !== null && book.otherReceivedCents > toCents(book.otherFunding) ? <p className="mt-1 text-xs text-muted-foreground">Review other funding if it covers this work.</p> : null}
            </div>
            <div className="grid min-w-0 items-center gap-x-5 gap-y-2 @[26rem]/book-series:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums wrap-anywhere">
                <div><dt className="text-xs text-muted-foreground">Series goal</dt><dd className="font-medium">{book.goalCents === null ? "Goal needed" : money(book.goalCents)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Assigned</dt><dd className="font-medium">{money(book.assignedCents)}</dd></div>
              </dl>
              {book.needsAssignmentCents !== null ? <div className="grid min-w-0 gap-1.5 text-sm wrap-anywhere">
                {fullyFunded ? <p className="flex items-center gap-1.5 font-medium"><Check aria-hidden className="size-4 shrink-0 text-success" />Fully funded</p>
                  : book.needsAssignmentCents > 0 ? <p className="text-muted-foreground"><strong className="font-semibold text-foreground tabular-nums">{money(book.needsAssignmentCents)}</strong> left to assign</p>
                  : null}
                {book.goalCents !== null && book.goalCents > 0 ? (
                  <Meter
                    aria-label={`Series funding for ${book.title}`}
                    value={book.assignedCents}
                    max={book.goalCents}
                    valueText={`${money(book.assignedCents)} of ${money(book.goalCents)} assigned`}
                  >
                    <MeterTrack className="h-1.5">
                      <MeterIndicator className={fullyFunded ? "bg-success" : "bg-primary/55"} />
                    </MeterTrack>
                  </Meter>
                ) : null}
              </div> : null}
            </div>
            {canEdit ? <div className="flex flex-wrap items-center gap-2 @[54rem]/book-series:justify-end">
              <Button size="sm" variant="outline" disabled={planning.pending || book.projectStatus === "cancelled"}
                onClick={event => open(event, { kind: "plan", bookId: book.id })}>{book.goalCents === null ? "Set goal" : "Review goal"}</Button>
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className="min-h-11 min-w-11"
                  ref={element => { if (element) bookMenus.current.set(book.id, element); else bookMenus.current.delete(book.id); }}
                  disabled={planning.pending} aria-label={`Actions for ${book.title}`} />}><Ellipsis className="size-4" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-44" finalFocus={controlsBookId === book.id ? "none" : "trigger"}>
                  {canAssign && assignableIds.has(book.id) && totals.readyCents > 0 ? <DropdownMenuItem onClick={() => showControls({ kind: "assign", bookId: book.id, requestId: crypto.randomUUID() }, bookMenus.current.get(book.id) ?? null)}>Assign funds</DropdownMenuItem> : null}
                  {canAssign && book.returnLimitCents > 0 ? <DropdownMenuItem onClick={() => showControls({ kind: "return", bookId: book.id, requestId: crypto.randomUUID() }, bookMenus.current.get(book.id) ?? null)}>Return funds</DropdownMenuItem> : null}
                  <DropdownMenuItem onClick={() => showControls({ kind: "remove", bookId: book.id }, bookMenus.current.get(book.id) ?? null)}>
                    {book.returnLimitCents > 0 ? "Review membership" : book.assignedCents > 0 ? "Close book funding" : "Remove book"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div> : null}
          </li>)}
        </ul>
      )}
      {historyBooks.length ? <details className="rounded-md border px-3 py-2">
        <summary className="cursor-pointer py-1 text-sm font-medium">Previously funded books ({historyBooks.length})</summary>
        <ul className="mt-2 divide-y">
          {historyBooks.map(book => <li key={book.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <Link className="text-primary hover:underline" href={`/projects/${book.slug}/budget?run=main`}>{book.title}</Link><span>{money(book.assignedCents)} assigned</span>
            {canAssign && book.returnLimitCents > 0 ? <Button size="sm" variant="outline" onClick={event => openTransfer(event, "return", book.id)}>Return funds</Button> : null}
          </li>)}
        </ul>
      </details> : null}
    </section>

    {series.transfers.length || series.history.length ? <section className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="series-activity">
      <h2 id="series-activity" className="text-base font-semibold">Activity</h2>
      {series.transfers.length ? <ul className="divide-y border-y">
        {series.transfers.map(transfer => <li key={transfer.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5 text-sm">
          <div><p className="font-medium">{transfer.title}</p><p className="text-xs text-muted-foreground">{transfer.refunded ? "Donation refund" : toCents(transfer.net) < 0 ? "Funds returned" : "Funds assigned"} · {formatDate(transfer.bookedOn)}</p></div>
          <div className="flex flex-wrap gap-x-4 gap-y-1"><span className="font-medium tabular-nums">{money(toCents(transfer.net))}</span>
            {isAdmin ? <Link className="font-medium text-primary hover:underline" href={`/donations?series=${series.id}&assignment=${transfer.id}`}>Source donations</Link> : null}
          </div>
        </li>)}
      </ul> : null}
      {series.history.length ? <details>
        <summary className="w-fit cursor-pointer py-2 text-sm font-medium">Series changes</summary>
        <ul className="grid gap-2 py-2 text-sm">
          {series.history.map(change => <li key={change.id}>
            {historyLabels[change.event]}{change.title ? ` · ${change.title}` : ""}{change.event === "goal_changed" ? ` · ${change.oldGoal === null ? "Goal needed" : money(toCents(change.oldGoal))} → ${change.goal === null ? "Goal needed" : money(toCents(change.goal))}` : ""}
            <span className="block text-xs text-muted-foreground">{change.actor ? `${change.actor} · ` : ""}{formatDate(change.date.toISOString())}</span>
          </li>)}
        </ul>
      </details> : null}
    </section> : null}
    {assured && campaigns.length ? <section className="rounded-xl border bg-card p-4 sm:p-5" aria-labelledby="series-campaigns">
      <h2 id="series-campaigns" className="mb-2 text-base font-semibold">Saved campaign matches</h2>
      {campaigns.map(campaign => <div key={campaign.key} className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm">
        <span className="min-w-0 wrap-anywhere">{campaign.label}</span>
        <Button size="sm" disabled={campaignPending} variant="outline" onClick={async () => {
          if (!await confirmDialog("Remove this campaign match for future donations?")) return;
          startCampaign(async () => {
            try {
              const result = await removeSeriesCampaign({ seriesId: current.id, key: campaign.key });
              if (result.error) toast.error(result.error);
              else toast.success("Campaign match removed.");
            } catch {
              toast.error("Could not remove the campaign match. Try again.");
            }
          });
        }}>Remove match</Button>
      </div>)}
    </section> : null}
    {controls?.kind === "assign" || controls?.kind === "return"
      ? <SeriesTransferDialog series={series} books={controls.kind === "assign" ? assignable : controlsBook ? [controlsBook] : []}
        initialBook={controls.bookId} requestId={controls.requestId} mode={controls.kind} onClose={() => setControls(null)} finalFocus={returnFocus} /> : null}
    {controls?.kind === "plan" ? <Dialog open onOpenChange={opened => { if (!opened && !planning.pending) setControls(null); }}>
      <DialogContent className="sm:max-w-lg" finalFocus={() => returnFocus?.isConnected ? returnFocus : booksHeading.current} showCloseButton={!planning.pending}>
        <DialogHeader>
          <DialogTitle>{controlsBook ? controlsBook.title : "Add book to series"}</DialogTitle>
          <DialogDescription>Choose the work this series will pay for and review the amount to raise.</DialogDescription>
        </DialogHeader>
        <SeriesBookPlan seriesId={current.id} currency={current.currency} book={controlsBook} initialProject={controls.projectId}
          initialCosts={controls.projectId === suggestedBook ? suggestedCosts : undefined}
          surplusCents={surplusCents}
          choices={choices} saving={planning.pending} error={error} onSave={savePlan} onCancel={() => setControls(null)} />
      </DialogContent>
    </Dialog> : null}
    {controls?.kind === "remove" && controlsBook ? <Dialog open onOpenChange={opened => { if (!opened && !planning.pending) setControls(null); }}>
      <DialogContent finalFocus={() => returnFocus} showCloseButton={!planning.pending}>
        <DialogHeader>
          <DialogTitle>{controlsBook.assignedCents > 0 ? "Close book funding" : "Remove book from series"}</DialogTitle>
          <DialogDescription>{controlsBook.assignedCents > 0 ? `${money(controlsBook.assignedCents)} is assigned to ${controlsBook.title}. Closing its goal keeps these funds and the book’s history.` : `${controlsBook.title} will leave this series and its goal will be removed.`}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (!planning.pending) closeBook(); }}>
          {controlsBook.returnLimitCents > 0 ? <p className="text-sm text-muted-foreground">Review or return {money(controlsBook.returnLimitCents)} in unused funds first.</p> : null}
          <div className="grid gap-2"><Label htmlFor="close-series-book-reason">Reason for change</Label>
            <Textarea id="close-series-book-reason" value={membershipReason} maxLength={500} onChange={event => setMembershipReason(event.target.value)} disabled={planning.pending} required />
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" type="button" disabled={planning.pending} onClick={() => setControls(null)}>Cancel</Button>
            <Button type="submit" disabled={planning.pending || membershipReason.trim().length < 3}>{planning.pending ? "Saving…" : controlsBook.assignedCents > 0 ? "Close book funding" : "Remove book"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog> : null}
    {controls?.kind === "settings" ? <Dialog open onOpenChange={opened => { if (!opened && !settings.pending) setControls(null); }}>
      <DialogContent finalFocus={() => returnFocus} showCloseButton={!settings.pending}>
        <DialogHeader><DialogTitle>Series settings</DialogTitle><DialogDescription>Close fundraising when you finish asking for donations.</DialogDescription></DialogHeader>
        <form className="grid gap-3" onSubmit={event => {
          event.preventDefault();
          if (settings.pending) return;
          setError("");
          const edit = { name: seriesName.trim(), status };
          settings.run(edit, () => updateBookSeries({ seriesId: series.id, ...edit }), {
            onSuccess: () => { setControls(null); toast.success("Series settings saved."); }, onError: setError,
          });
        }}>
          <div className="grid gap-2"><Label htmlFor="edit-series-name">Series name</Label>
            <Input id="edit-series-name" value={seriesName} onChange={event => setSeriesName(event.target.value)} maxLength={160} required disabled={settings.pending} />
          </div>
          <div className="grid gap-2"><Label htmlFor="edit-series-status">Fundraising status</Label>
            <select id="edit-series-status" value={status} onChange={event => setStatus(event.target.value as SeriesDetail["status"])}
              disabled={settings.pending} className="min-h-11 rounded-lg border bg-background px-3 text-sm">
              <option value="open">Fundraising open</option>
              <option value="closed">Fundraising closed</option>
              <option value="archived" disabled={series.status === "open" || totals.readyCents !== 0}>Archived</option>
            </select>
            <p className="text-xs text-muted-foreground">You can assign the remaining balance after closing fundraising.</p>
          </div>
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" type="button" disabled={settings.pending} onClick={() => setControls(null)}>Cancel</Button>
            <Button type="submit" disabled={settings.pending || !seriesName.trim()}>{settings.pending ? "Saving…" : "Save settings"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog> : null}
  </PageShell>;
}
