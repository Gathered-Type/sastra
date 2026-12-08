"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toCents } from "@/lib/budget/reconcile-math";
import { confirmSeriesTransfer } from "@/lib/book-series/actions";
import { formatSeriesMoney } from "@/lib/book-series/model";
import type { SeriesBook, SeriesDetail } from "@/lib/book-series/queries";

export function SeriesTransferDialog({ series, books, initialBook, requestId, mode, onClose, finalFocus }: {
  series: SeriesDetail;
  books: SeriesBook[];
  initialBook: string;
  requestId: string;
  mode: "assign" | "return";
  onClose: () => void;
  finalFocus: HTMLButtonElement | null;
}) {
  const router = useRouter();
  const [bookId, setBookId] = useState(initialBook);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const book = books.find(item => item.id === bookId);
  const money = (value: number) => formatSeriesMoney(value, series.currency);
  const isReturn = mode === "return";
  const ready = series.totals.readyCents;
  const limit = Math.max(0, isReturn ? book?.returnLimitCents ?? 0 : Math.min(ready, book?.needsAssignmentCents ?? 0));
  const amountCents = toCents(amount);
  const valid = Boolean(book) && amountCents > 0 && amountCents <= limit;
  const change = valid ? (isReturn ? -amountCents : amountCents) : 0;

  function confirmTransfer() {
    if (!valid || pending || (isReturn && reason.trim().length < 3)) return;
    setError("");
    startTransition(async () => {
      try {
        const result = await confirmSeriesTransfer({
          seriesId: series.id, bookId, requestId, cents: amountCents, action: mode, reason: isReturn ? reason : undefined,
        });
        if (result.error) {
          setError(result.error);
          router.refresh();
          return;
        }
        toast.success(isReturn ? "Funds returned to the series." : `${money(amountCents)} assigned to ${book?.title}.`);
        onClose();
      } catch {
        setError("Could not save. Check your connection and try again.");
      }
    });
  }

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent finalFocus={() => finalFocus} showCloseButton={!pending} className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{isReturn ? "Return unused funds" : "Assign series funds"}</DialogTitle>
        <DialogDescription>{isReturn ? "Return funds from the book budget to the same series." : "Move funds from this series to one book’s budget."}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={event => { event.preventDefault(); confirmTransfer(); }}>
        <div className="grid gap-2">
          <Label htmlFor="transfer-book">Book</Label>
          <select id="transfer-book" value={bookId} disabled={pending || isReturn} onChange={event => { setBookId(event.target.value); setAmount(""); setError(""); }}
            className="min-h-11 min-w-0 rounded-lg border bg-background px-3 text-sm">
            <option value="">Choose a book</option>
            {books.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
          {book?.scope ? <p className="text-sm text-muted-foreground">{book.scope}</p> : null}
        </div>
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <Label htmlFor="transfer-amount">Amount ({series.currency})</Label>
            {limit > 0 ? <Button type="button" variant="ghost" size="xs" onClick={() => setAmount((limit / 100).toFixed(2))} disabled={pending}>Use available up to {isReturn ? "unused funds" : "the book’s goal"}</Button> : null}
          </div>
          <Input id="transfer-amount" type="number" min="0.01" step="0.01" value={amount} aria-describedby="transfer-limit"
            onChange={event => setAmount(event.target.value)} disabled={pending || !book} required />
          <p id="transfer-limit" className={amountCents > limit ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {book ? `Up to ${money(limit)}` : "Select a book to see its limit."}
          </p>
        </div>
        {isReturn ? <div className="grid gap-2">
          <Label htmlFor="transfer-reason">Reason for return</Label>
          <Textarea id="transfer-reason" value={reason} onChange={event => setReason(event.target.value)} maxLength={500} required disabled={pending} />
        </div> : null}
        <dl className="grid gap-2 rounded-lg border bg-muted/40 p-3 text-sm" aria-live="polite">
          <div className="flex justify-between gap-2"><dt>Ready to assign {valid ? "after saving" : "now"}</dt><dd className="font-medium tabular-nums">{money(ready - change)}</dd></div>
          {book?.needsAssignmentCents != null ? <div className="flex justify-between gap-2"><dt>Book still needs</dt><dd className="font-medium tabular-nums">{money(book.needsAssignmentCents - change)}</dd></div> : null}
        </dl>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending || !valid || (isReturn && reason.trim().length < 3)}>
            {pending ? "Saving…" : isReturn ? "Confirm return" : "Confirm assignment"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
