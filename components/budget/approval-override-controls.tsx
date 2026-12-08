"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { overrideBudgetApproval } from "@/lib/budget/approval-actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** Super-admin release of the current round; the reason is shown to the approvers. */
export function ApprovalOverrideControls({
  requestId,
  fingerprint,
  waitingFor,
  approvalKind,
}: {
  requestId: string;
  fingerprint: string;
  waitingFor: string[];
  approvalKind: "proposal" | "budget";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const reasonId = useId();
  const names = waitingFor.join(", ") || "the other approvers";

  function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    start(async () => {
      try {
        const result = await overrideBudgetApproval({
          requestId,
          fingerprint,
          reason,
        });
        if (result.error) {
          setError(result.error);
          toast.error(result.error);
          return;
        }
        toast.success(
          approvalKind === "proposal"
            ? "Proposal approved. You can send it now."
            : "Budget approved. You can send the proposal now.",
        );
        setOpen(false);
        router.refresh();
      } catch {
        const message =
          "Could not approve. Check your internet and try again. Your reason is still here.";
        setError(message);
        toast.error(message);
      } finally {
        inFlight.current = false;
      }
    });
  }

  return (
    <div
      className="space-y-3 rounded-lg border border-dashed p-4"
      aria-busy={pending}
    >
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <p className="text-sm font-semibold">Super admin override</p>
          <p className="text-sm text-muted-foreground">
            Approve this version now without waiting for {names}. They will see
            your reason. If the quotation changes later, they must review it
            again.
          </p>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {open ? (
        <div className="space-y-2">
          <Label htmlFor={reasonId}>Why are you approving without them?</Label>
          <Textarea
            id={reasonId}
            value={reason}
            maxLength={2000}
            disabled={pending}
            onChange={(event) => setReason(event.target.value)}
            placeholder="For example, the approved budget stays the same and the project title changes."
            rows={2}
            autoFocus
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={pending || !reason.trim()}
              data-agent-confirm={`Approve this ${approvalKind} without waiting for every approver`}
              onClick={confirm}
            >
              {pending ? (
                <Loader2
                  className="size-4 motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert className="size-4" />
              )}
              {pending ? "Approving…" : "Approve and allow sending"}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setOpen(true)}
        >
          <ShieldAlert className="size-4" />
          Approve as super admin
        </Button>
      )}
    </div>
  );
}
