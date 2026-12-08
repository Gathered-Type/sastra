"use client";

import { useId, useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchablePicker } from "@/components/ui/searchable-picker";
import { toCents } from "@/lib/budget/reconcile-math";
import { reviewSeriesBookCosts, type saveSeriesBookPlan } from "@/lib/book-series/actions";
import { formatSeriesMoney } from "@/lib/book-series/model";
import type { SeriesBook, SeriesBookChoice } from "@/lib/book-series/queries";

export type SeriesPlanInput = Parameters<typeof saveSeriesBookPlan>[0];
export type SeriesPlanCosts = {
  costs: { id: string; amount: string; label: string }[];
  otherReceivedCents: number;
  currencyMatches: boolean;
};

function bookChoiceNote(book: SeriesBookChoice, seriesId: string) {
  if (book.membership?.id === seriesId) return "Already in this series";
  if (book.membership) return `In ${book.membership.name}`;
  return book.currencyMatches ? null : "Different budget currency";
}

export function SeriesBookPlan({ seriesId, currency, book, initialProject, initialCosts, surplusCents, choices, saving, error, onSave, onCancel }: {
  seriesId: string;
  currency: string;
  book?: SeriesBook;
  initialProject?: string;
  initialCosts?: SeriesPlanCosts;
  surplusCents: number;
  choices: SeriesBookChoice[];
  saving: boolean;
  error: string;
  onSave: (input: SeriesPlanInput) => void;
  onCancel: () => void;
}) {
  const prefix = useId();
  const [projectId, setProjectId] = useState(book?.projectId ?? initialProject ?? "");
  const [current, setCurrent] = useState<SeriesPlanCosts | null>(book ? {
    costs: book.costs, otherReceivedCents: book.otherReceivedCents, currencyMatches: book.currencyMatches,
  } : initialCosts ?? null);
  const [scope, setScope] = useState(book?.scope ?? "");
  const [lines, setLines] = useState(book?.costLines.map(line => line.id) ?? []);
  const [estimate, setEstimate] = useState(book?.estimatedCost ?? "");
  const [other, setOther] = useState(book?.otherFunding === "0.00" ? "" : book?.otherFunding ?? "");
  const [coverageNote, setCoverageNote] = useState(book?.coverageNote ?? "");
  const [goalOverride, setGoalOverride] = useState(book?.goal ?? "");
  const [mode, setMode] = useState<"budget" | "estimate">(book?.estimatedCost || initialCosts?.costs.length === 0 ? "estimate" : "budget");
  const [loadError, setLoadError] = useState("");
  const [loading, startTransition] = useTransition();
  const selected = current?.costs.filter(line => lines.includes(line.id)) ?? [];
  const knownCost = mode === "budget" ? selected.length > 0 : estimate !== "";
  const plannedCost = mode === "budget" ? selected.reduce((sum, line) => sum + toCents(line.amount), 0) : toCents(estimate);
  const suggested = Math.max(0, plannedCost - toCents(other));
  const paid = (book?.assignedCents ?? 0) > 0;
  const reviewedGoal = goalOverride === "" ? (knownCost ? suggested : null) : toCents(goalOverride);
  const format = (value: number) => formatSeriesMoney(value, currency);
  const busy = saving || loading;
  const options = useMemo(() => choices.map(option => ({
    ...option, label: option.title, detail: bookChoiceNote(option, seriesId), disabled: Boolean(option.membership),
  })), [choices, seriesId]);
  const choice = options.find(option => option.id === projectId) ?? null;
  const membershipNote = choice?.disabled ? choice.detail : null;
  const canSave = Boolean(projectId && current && (book || (choice && !choice.membership)) && !busy
    && (reviewedGoal === null || scope.trim()));
  const previewGoal = !book && canSave && knownCost && reviewedGoal !== null && Number.isSafeInteger(reviewedGoal)
    && reviewedGoal > 0 && reviewedGoal <= suggested && surplusCents > 0 ? reviewedGoal : null;

  function choose(nextId: string) {
    if (nextId !== projectId) {
      setScope("");
      setEstimate("");
      setOther("");
      setCoverageNote("");
      setGoalOverride("");
    }
    setProjectId(nextId);
    setCurrent(null);
    setLines([]);
    setLoadError("");
    if (!nextId) return;
    startTransition(async () => {
      try {
        const result = await reviewSeriesBookCosts({ seriesId, projectId: nextId });
        if (result.error || !result.costs) {
          setLoadError(result.error ?? "Could not load this budget. Try again.");
          return;
        }
        setCurrent(result);
        setMode(result.costs.length ? "budget" : "estimate");
      } catch {
        setLoadError("Could not load this budget. Try again.");
      }
    });
  }

  return <form className="grid gap-4" onSubmit={event => {
    event.preventDefault();
    if (!canSave) return;
    onSave({
      seriesId, projectId, bookId: book?.id, scope,
      lineIds: mode === "budget" ? selected.map(line => line.id) : [],
      estimatedCostCents: mode === "estimate" && estimate !== "" ? toCents(estimate) : null,
      otherFundingCents: toCents(other), coverageNote, goalCents: reviewedGoal,
    });
  }}>
    {!book ? <div className="grid min-w-0 gap-2">
      <Label htmlFor={`${prefix}-book`}>Book project</Label>
      <SearchablePicker id={`${prefix}-book`} label="Book project" options={options} value={choice} disabled={busy}
        describedBy={membershipNote ? `${prefix}-membership` : undefined}
        placeholder="Search book titles…" empty="No matching book projects."
        onChange={option => {
          if ((option?.id ?? "") !== projectId) choose(option?.id ?? "");
        }} />
      {membershipNote ? <p id={`${prefix}-membership`} className="text-sm text-muted-foreground">{membershipNote}</p> : null}
      {projectId && !membershipNote && !current && !loading ? <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => choose(projectId)}>Load book budget</Button> : null}
      {loading ? <p role="status" className="text-sm text-muted-foreground">Loading book budget…</p> : null}
    </div> : null}
    {projectId && current?.currencyMatches === false ? <p className="rounded-md bg-warning/10 p-3 text-sm">The book uses a different currency. You can add it now and set a {currency} goal after reviewing its budget currency.</p> : null}
    {projectId && current?.currencyMatches ? <>
      <div className="grid gap-2">
        <Label htmlFor={`${prefix}-scope`}>Work covered</Label>
        <Input id={`${prefix}-scope`} placeholder="For example, translation and editing" value={scope} maxLength={500} disabled={saving || paid}
          onChange={event => setScope(event.target.value)} />
      </div>
      <fieldset disabled={saving || paid} className="grid gap-2">
        <legend id={`${prefix}-mode-label`} className="mb-2 text-sm font-medium">How to set the cost</legend>
        <RadioGroup aria-labelledby={`${prefix}-mode-label`} name={`${prefix}-mode`} orientation="horizontal" className="flex-wrap gap-x-4 gap-y-1" value={mode}
          onValueChange={next => { if (next) { setMode(next); setGoalOverride(""); } }}>
          <label className="flex min-h-10 items-center gap-2 pointer-coarse:min-h-11"><RadioGroupItem value="budget" /> Budget lines</label>
          <label className="flex min-h-10 items-center gap-2 pointer-coarse:min-h-11"><RadioGroupItem value="estimate" /> Working estimate</label>
        </RadioGroup>
        {mode === "budget" ? (
          current.costs.length ? <div className="max-h-44 divide-y overflow-y-auto rounded-md border px-3">
            {current.costs.map(line => <Label key={line.id} className="grid min-h-11 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 py-1 text-sm font-normal">
              <Checkbox checked={lines.includes(line.id)} onCheckedChange={checked => {
                const next = checked ? [...lines, line.id] : lines.filter(id => id !== line.id);
                setLines(next);
                setGoalOverride("");
                if (!scope || scope === selected.map(item => item.label).join(", ")) {
                  setScope(current.costs.filter(item => next.includes(item.id)).map(item => item.label).join(", ").slice(0, 500));
                }
              }} />
              <span className="wrap-anywhere">{line.label}</span><span className="tabular-nums">{format(toCents(line.amount))}</span>
            </Label>)}
          </div> : <p className="text-sm text-muted-foreground">Add budget lines later or enter a working estimate.</p>
        ) : <div className="grid gap-2">
          <Label htmlFor={`${prefix}-estimate`}>Estimated cost ({currency})</Label>
          <Input id={`${prefix}-estimate`} type="number" min="0" step="0.01" value={estimate} onChange={event => { setEstimate(event.target.value); setGoalOverride(""); }} />
        </div>}
      </fieldset>
      {paid ? <p className="text-xs text-muted-foreground">Return the existing assignments before changing the work covered.</p> : null}
      {book?.costChanged ? <p className="text-sm text-warning-text">The budget changed. Review the saved goal of {book.goalCents === null ? "an open amount" : format(book.goalCents)} and today’s costs before saving.</p> : null}
      {knownCost ? <>
        <div className="grid grid-cols-2 gap-3 border-t pt-4">
          <div className="grid content-start gap-2">
            <Label htmlFor={`${prefix}-other`}>Other funding ({currency})</Label>
            <Input id={`${prefix}-other`} type="number" min="0" step="0.01" value={other} disabled={saving}
              onChange={event => { setOther(event.target.value); setGoalOverride(""); }} />
          </div>
          <div className="grid content-start gap-2">
            <Label htmlFor={`${prefix}-goal`}>Series goal ({currency})</Label>
            <Input id={`${prefix}-goal`} type="number" min="0" step="0.01" placeholder={(suggested / 100).toFixed(2)}
              value={goalOverride} disabled={saving} onChange={event => setGoalOverride(event.target.value)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{format(plannedCost)} in costs. Apply other funding only to work it covers. This book has received {format(current.otherReceivedCents)} outside the series.</p>
        {previewGoal !== null ? (
          <dl aria-live="polite" className="grid grid-cols-2 gap-3 rounded-md border bg-muted/40 p-3 text-sm">
            <div>
              <dt className="text-muted-foreground">Available from series</dt>
              <dd className="font-semibold tabular-nums wrap-anywhere">{format(Math.min(previewGoal, surplusCents))}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{previewGoal > surplusCents ? "Still to raise for this book" : "Left for more books"}</dt>
              <dd className="font-semibold tabular-nums wrap-anywhere">{format(Math.abs(surplusCents - previewGoal))}</dd>
            </div>
          </dl>
        ) : null}
        {toCents(other) > 0 ? <div className="grid gap-2">
          <Label htmlFor={`${prefix}-coverage`}>What does the other funding cover?</Label>
          <Input id={`${prefix}-coverage`} value={coverageNote} onChange={event => setCoverageNote(event.target.value)} maxLength={500} required disabled={saving} />
        </div> : null}
      </> : <p className="text-sm text-muted-foreground">You can save this book now and set its goal later.</p>}
    </> : null}
    {(loadError || error) ? <p role="alert" className="text-sm text-destructive">{loadError || error}</p> : null}
    <DialogFooter>
      <Button variant="outline" type="button" disabled={saving} onClick={onCancel}>Cancel</Button>
      <Button type="submit" disabled={!canSave}>{saving ? "Saving…" : book ? "Save goal" : "Add book"}</Button>
    </DialogFooter>
  </form>;
}
