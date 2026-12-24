"use client";

import { SaveStatus } from "./save-status";

import { useState } from "react";
import { MessageCircle } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { updateAssistantChatEnabled } from "@/lib/ai/usage-actions";

export function AssistantChatToggle({ defaultEnabled }: { defaultEnabled: boolean }) {
  const [saved, setSaved] = useState(false);
  const setting = useOptimisticAction({
    state: defaultEnabled,
    update: (_current, enabled: boolean) => enabled,
  });

  return (
    <section
      aria-labelledby="assistant-chat-heading"
      className="overflow-hidden rounded-xl border bg-card"
    >
      <div className="flex min-h-20 items-start gap-3 px-4 py-4 sm:px-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <MessageCircle className="size-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <h3 id="assistant-chat-heading" className="font-heading text-base font-medium">
            Chat and direct messages
          </h3>
          <p className="text-sm text-muted-foreground">
            The assistant reads new messages each morning. It looks for questions and work nobody
            has answered or added as a task, and lists them in the morning summary of the person
            who owes them. Each person sees only what comes from conversations they can open.
          </p>
          <p className="text-sm text-muted-foreground">
            This includes direct messages. Their text is sent to outside AI services to be read.
            Tell your team before you turn this on.
          </p>
          <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
            <Checkbox
              checked={setting.state}
              disabled={setting.pending}
              onCheckedChange={() => {
                const enabled = !setting.state;
                setting.run(enabled, () => updateAssistantChatEnabled({ enabled }), {
                  onSuccess: () => setSaved(true),
                  onError: () => setSaved(false),
                  errorMessage: "Couldn't save the setting. Try again.",
                });
              }}
            />
            Let the assistant read chat and direct messages
          </label>
          <SaveStatus pending={setting.pending} saved={saved} />
        </div>
      </div>
    </section>
  );
}
