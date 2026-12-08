"use client";

import * as React from "react";
import { toast } from "sonner";

import { authClient } from "@/lib/auth/client";
import { Button } from "@/components/ui/button";

/**
 * Approve or cancel an assistant's connection request. The auth client adds
 * the signed request from this page's URL and sends the browser back to the
 * assistant when the server answers, so there is nothing to undo locally.
 */
export function ConnectApproval() {
  const [pending, setPending] = React.useState<"accept" | "cancel" | null>(null);

  async function answer(accept: boolean) {
    if (pending) return;
    setPending(accept ? "accept" : "cancel");
    try {
      const { error } = await authClient.oauth2.consent({ accept });
      if (error) {
        toast.error(
          error.message || "Couldn't connect the assistant. Go back to the assistant and try again."
        );
        setPending(null);
      }
      // On success the browser is already leaving for the assistant.
    } catch {
      toast.error("Couldn't connect the assistant. Check your internet and try again.");
      setPending(null);
    }
  }

  return (
    <div className="grid gap-2">
      <Button
        type="button"
        className="w-full"
        disabled={pending !== null}
        data-agent-confirm="Connects this AI assistant to project and payment information"
        onClick={() => answer(true)}
      >
        {pending === "accept" ? "Connecting…" : "Connect assistant"}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={pending !== null}
        onClick={() => answer(false)}
      >
        {pending === "cancel" ? "Cancelling…" : "Cancel"}
      </Button>
    </div>
  );
}
