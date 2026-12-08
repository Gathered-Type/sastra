"use client";

import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchablePicker, type PickerOption } from "@/components/ui/searchable-picker";
import { toCents } from "@/lib/budget/reconcile-math";
import { formatSeriesMoney, planSeriesRefund } from "@/lib/book-series/model";
import type { DonationSeriesDraft, DonationSeriesRefundSource } from "@/lib/donations/types";

const selectClass = "min-h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50";

export type FundingDestination = PickerOption & { kind: "project" | "series"; targetId: string };

export function seriesRefundPreview(row: DonationSeriesDraft, sources: DonationSeriesRefundSource[]) {
  const source = sources.find(item => item.id === row.refundOfId && item.seriesId === row.seriesId);
  if (!source) return null;
  return planSeriesRefund(source, -toCents(row.amount), -toCents(row.netAmount));
}

export function SeriesAllocationFields({
  row, currency, negative, destinations, sources, pending, campaignLabel, locked, onChange, onChooseProject, onRemove, available,
}: {
  row: DonationSeriesDraft;
  currency: string;
  negative: boolean;
  destinations: FundingDestination[];
  sources: DonationSeriesRefundSource[];
  pending: boolean;
  campaignLabel?: string | null;
  locked: boolean;
  onChange: (row: DonationSeriesDraft) => void;
  onChooseProject: (projectId: string) => void;
  onRemove: () => void;
  available: string;
}) {
  const refundSources = sources.filter(source => source.seriesId === row.seriesId);
  const preview = negative && !locked ? seriesRefundPreview(row, refundSources) : null;
  const money = (cents: number) => formatSeriesMoney(cents, currency);
  return <div className="grid gap-3 rounded-lg bg-muted/35 p-3">
    <div className="flex items-end gap-2">
      <div className="grid min-w-0 flex-1 gap-1">
        <Label htmlFor={`series-${row.key}`}>Series fund</Label>
        <SearchablePicker<FundingDestination> id={`series-${row.key}`} label="Series fund" options={destinations}
          value={row.seriesId ? destinations.find(item => item.id === `series:${row.seriesId}`) ?? {
            id: `series:${row.seriesId}`, kind: "series", targetId: row.seriesId, label: row.seriesTitle,
          } : null}
          placeholder="Search projects or series…" empty="No matching projects or series." disabled={pending || locked}
          onChange={option => {
            if (option?.kind === "project") {
              onChooseProject(option.targetId);
            } else if ((option?.targetId ?? "") !== row.seriesId) {
              onChange({ ...row, seriesId: option?.targetId ?? "", seriesTitle: option?.label ?? "", refundOfId: null, rememberCampaign: false });
            }
          }} />
      </div>
      {!locked ? <Button type="button" variant="ghost" size="icon" aria-label="Remove series allocation" disabled={pending} onClick={onRemove}><Trash2 className="size-4" /></Button> : null}
    </div>
    {negative && !locked ? <div className="grid gap-1">
      <Label htmlFor={`original-${row.key}`}>Original series donation</Label>
      <select id={`original-${row.key}`} className={selectClass} value={row.refundOfId ?? ""} disabled={pending || !row.seriesId}
        onChange={event => onChange({ ...row, refundOfId: event.target.value })}>
        <option value="">{refundSources.length ? "Choose the original donation" : "No original donations available"}</option>
        {refundSources.map(source => <option key={source.id} value={source.id}>{source.donor} · {source.date} · {money(source.grossCents)} remaining</option>)}
      </select>
    </div> : null}
    <div className="grid grid-cols-2 gap-2">
      <div className="grid content-start gap-1">
        <Label htmlFor={`gross-${row.key}`}>Gross ({currency})</Label>
        <Input id={`gross-${row.key}`} type="number" step="0.01" value={row.amount} disabled={pending || locked}
          onChange={event => onChange({ ...row, amount: event.target.value, netAmount: row.netAmount === row.amount ? event.target.value : row.netAmount })} />
        {available && available !== row.amount && !locked ? <Button className="w-fit px-0" type="button" variant="ghost" size="xs" disabled={pending}
          onClick={() => onChange({ ...row, amount: available, netAmount: row.netAmount === row.amount ? available : row.netAmount })}>Use remaining</Button> : null}
      </div>
      <div className="grid content-start gap-1">
        <Label htmlFor={`net-series-${row.key}`}>{negative ? "Net refund" : "Net to series"} ({currency})</Label>
        <Input id={`net-series-${row.key}`} type="number" step="0.01" value={row.netAmount} disabled={pending || locked}
          onChange={event => onChange({ ...row, netAmount: event.target.value })} />
      </div>
    </div>
    {negative ? (locked ? <p className="text-xs text-muted-foreground">This refund is posted and linked to its original donation.</p>
      : row.refundOfId && !preview ? <p className="text-xs text-destructive">Check the amounts left on the original donation.</p>
        : preview && (preview.draws.length > 0 || preview.shortfallCents > 0) ? <div className="rounded-md border border-warning/30 bg-warning/8 p-2 text-xs">
          {preview.draws.length ? <>
            <p>Posting this refund reduces these book budgets. If funds are already spent, their available balance can fall below zero.</p>
            <ul className="mt-1 grid gap-1">{preview.draws.map(draw => <li key={draw.id}>{refundSources.find(source => source.id === row.refundOfId)?.books.find(book => book.id === draw.id)?.title} · −{money(draw.cents)}</li>)}</ul>
          </> : null}
          {preview.shortfallCents > 0 ? <p>The refund also reduces the series balance by {money(preview.shortfallCents)} beyond the amount this donation provided.</p> : null}
        </div> : null)
      : <p className="text-xs text-muted-foreground">Check the giving statement. {money(toCents(row.amount) - toCents(row.netAmount))} in deductions.</p>}
    {campaignLabel && !negative && row.seriesId && !locked ? <Label className="flex items-start gap-2 text-xs font-normal">
      <Checkbox checked={row.rememberCampaign ?? false} disabled={pending}
        onCheckedChange={checked => onChange({ ...row, rememberCampaign: checked === true })} />
      <span>Suggest this series for future donations from “{campaignLabel}”.</span>
    </Label> : null}
  </div>;
}
