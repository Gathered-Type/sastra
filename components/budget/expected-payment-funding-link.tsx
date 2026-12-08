"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { confirmDonationMouPaymentMatch } from "@/lib/donations/actions";
import type { ReceivedFundingOption } from "@/lib/donations/mou-link";
import { formatDate } from "@/lib/format";

const cents = (amount: string) => Math.round(Number(amount) * 100);
const money = (amount: string | number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount));

export function ExpectedPaymentFundingLink({
  payment,
  paymentLabel,
  receipts,
  onLinked,
  onCancel,
  onRecordNew,
  onPendingChange,
}: {
  payment: { id: string; amount: string; currency: string };
  paymentLabel: string;
  receipts: ReceivedFundingOption[];
  onLinked: (receipt: ReceivedFundingOption) => void;
  onCancel: () => void;
  onRecordNew: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const id = useId();
  const router = useRouter();
  const exact = receipts.filter((receipt) => cents(receipt.amount) === cents(payment.amount));
  const ordered = [...exact, ...receipts.filter((receipt) => !exact.includes(receipt))];
  const [receiptId, setReceiptId] = useState(exact.length === 1 ? exact[0].receiptId : "");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submitting = useRef(false);
  const selected = receipts.find((receipt) => receipt.receiptId === receiptId);
  const amountUnset = cents(payment.amount) === 0;
  const difference = selected && !amountUnset ? cents(selected.amount) - cents(payment.amount) : 0;

  function confirm() {
    if (!selected || submitting.current || (difference !== 0 && reason.trim().length < 3)) return;
    submitting.current = true;
    onPendingChange(true);
    setError(null);
    start(async () => {
      try {
        const result = await confirmDonationMouPaymentMatch({
          returnTo: window.location.pathname + window.location.search + window.location.hash,
          allocationId: selected.allocationId,
          paymentId: payment.id,
          expectedPaymentAmount: Number(payment.amount),
          expectedReceiptAmount: Number(selected.amount),
          differenceReason: reason.trim() || undefined,
          setPaymentAmountFromReceipt: amountUnset || undefined,
        });
        if (result.error) throw new Error(result.error);
        onLinked(selected);
        toast.success("Funding linked. The expected payment is now received.");
        router.refresh();
      } catch (error) {
        setError(error instanceof Error ? error.message : "Could not link funding. Try again.");
      } finally {
        submitting.current = false;
        onPendingChange(false);
      }
    });
  }

  return (
    <fieldset disabled={pending} aria-busy={pending} className="min-w-0 space-y-3 rounded-lg border bg-muted/25 p-3">
      <legend className="sr-only">Link received funding</legend>
      <div>
        <p className="font-medium">Link received funding</p>
        <p className="mt-1 text-sm font-medium">{paymentLabel}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Choose the funding that completes this expected payment. No new funding is recorded.
        </p>
      </div>
      <fieldset className="min-w-0">
        <legend id={`${id}-funding-label`} className="mb-2 text-xs font-medium">Funding already recorded for this project</legend>
        <RadioGroup aria-labelledby={`${id}-funding-label`} name={`${id}-funding`} value={receiptId || null}
          onValueChange={next => { if (next) { setReceiptId(next); setReason(""); setError(null); } }}>
          {ordered.map((receipt) => (
            <label key={receipt.receiptId} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border bg-background p-3 has-data-checked:border-primary">
              <RadioGroupItem value={receipt.receiptId} className="mt-1" />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="break-words font-medium">{receipt.source || "Donation"}</span>
                  <span className="font-semibold tabular-nums">{money(receipt.amount, receipt.currency)}</span>
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{receipt.receivedDate ? `Received ${formatDate(receipt.receivedDate)}` : "Received date not recorded"}</span>
                  <span>{money(receipt.availableAmount, receipt.currency)} available after fee</span>
                  {cents(receipt.amount) === cents(payment.amount) ? <span className="font-medium text-success">Same amount</span> : null}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      {selected ? <>
        {selected.paymentIds.length > 1 ? <p className="text-xs text-muted-foreground">This funding can link to other expected payments too. Check the payment details above.</p> : null}
        <dl className="grid gap-2 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Expected</dt><dd className="font-medium tabular-nums">{amountUnset ? "No amount yet" : money(payment.amount, payment.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Already received</dt><dd className="font-medium tabular-nums">{money(selected.amount, payment.currency)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Difference</dt><dd className="font-medium tabular-nums">{money(Math.abs(difference) / 100, payment.currency)}{difference > 0 ? " more" : difference < 0 ? " less" : ""}</dd></div>
        </dl>
        {amountUnset ? <p className="text-xs text-muted-foreground">Linking saves {money(selected.amount, payment.currency)} as the expected amount and marks it received.</p> : null}
        {difference !== 0 ? <div className="space-y-1.5">
          <Label htmlFor={`${id}-reason`}>Reason for the difference</Label>
          <Textarea id={`${id}-reason`} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          <p className="text-xs text-muted-foreground">Explain why this completes the expected payment. Leave part payments open.</p>
        </div> : null}
        <p className="text-xs text-muted-foreground">The recorded funding, date, and organization donation fee stay unchanged.</p>
      </> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {!amountUnset ? <Button type="button" variant="link" size="sm" className="mr-auto" onClick={onRecordNew}>Record a separate payment</Button> : null}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" disabled={pending || !selected || (difference !== 0 && reason.trim().length < 3)} onClick={confirm}>
          {pending ? "Linking funding…" : "Link and mark received"}
        </Button>
      </div>
    </fieldset>
  );
}
