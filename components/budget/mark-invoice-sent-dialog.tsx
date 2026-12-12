"use client";

import { useState } from "react";
import { MailCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export type MarkInvoiceSentValues = { sentOn: string; recipientEmail: string };

/**
 * Record an invoice that was sent from the person's own email. The form opens
 * with today's date and the invoice's recipient; saving sends nothing.
 */
export function MarkInvoiceSentDialog({
  invoiceNumber,
  defaultEmail,
  todayIso,
  onCancel,
  onConfirm,
}: {
  invoiceNumber: string | null;
  defaultEmail: string;
  todayIso: string;
  onCancel: () => void;
  onConfirm: (values: MarkInvoiceSentValues) => void;
}) {
  return (
    <Dialog open={invoiceNumber !== null} onOpenChange={(open) => (open ? null : onCancel())}>
      <DialogContent className="sm:max-w-md">
        {invoiceNumber !== null ? (
          <MarkSentForm
            key={invoiceNumber}
            invoiceNumber={invoiceNumber}
            defaultEmail={defaultEmail}
            todayIso={todayIso}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentForm({
  invoiceNumber,
  defaultEmail,
  todayIso,
  onCancel,
  onConfirm,
}: {
  invoiceNumber: string;
  defaultEmail: string;
  todayIso: string;
  onCancel: () => void;
  onConfirm: (values: MarkInvoiceSentValues) => void;
}) {
  const [sentOn, setSentOn] = useState(todayIso);
  const [recipientEmail, setRecipientEmail] = useState(defaultEmail);
  const valid = Boolean(sentOn) && sentOn <= todayIso && /\S+@\S+\.\S+/.test(recipientEmail.trim());
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onConfirm({ sentOn, recipientEmail: recipientEmail.trim() });
      }}
    >
      <DialogHeader>
        <DialogTitle>Mark invoice {invoiceNumber} as sent</DialogTitle>
        <DialogDescription>
          Use this when you sent the invoice from your own email, for example as a
          reply to the partner. Sastra records it as sent. It does not send anything.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Field>
          <FieldLabel>Sent on</FieldLabel>
          <Input
            type="date"
            max={todayIso}
            value={sentOn}
            onChange={(event) => setSentOn(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>Sent to</FieldLabel>
          <Input
            type="email"
            value={recipientEmail}
            onChange={(event) => setRecipientEmail(event.target.value)}
          />
        </Field>
      </div>
      <FieldDescription>
        If the correspondence address was copied on your email, Sastra usually
        finds it and marks it sent by itself.
      </FieldDescription>
      <DialogFooter className="gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!valid}>
          <MailCheck className="size-4" />
          Mark as sent
        </Button>
      </DialogFooter>
    </form>
  );
}
