"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { cn } from "@/lib/utils";

type NumberProps = {
  label: string;
  max: number;
} & (
  | { nullable?: false; value: number; clearToZero?: boolean; onSave: (next: number) => Promise<unknown> }
  | { nullable: true; value: number | null; clearToZero?: never; onSave: (next: number | null) => Promise<unknown> }
);

export function TeamNumberInput(props: NumberProps) {
  const { label, value, max, clearToZero } = props;
  const edit = useOptimisticAction<number | null, number | null>({ state: value, update: (_, next) => next });
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>();
  const display = edit.state === null || (clearToZero && edit.state === 0) ? "" : String(edit.state);

  function commit(input: HTMLInputElement) {
    setDraft(null);
    if (!input.validity.valid || (!props.nullable && !clearToZero && input.value === "")) {
      toast.error(`${label} needs a whole number from 0 to ${max}. The previous value was kept.`);
      return;
    }
    const next = props.nullable && input.value === "" ? null : Number(input.value);
    if (next === edit.state || edit.pending) return;
    edit.run(next, () => props.nullable ? props.onSave(next) : props.onSave(Number(next)), {
      errorMessage: `Could not save ${label}. Try again.`,
      onSuccess: () => setSaved(next),
    });
  }

  return (
    <span className={cn("relative inline-flex min-w-0", clearToZero || props.nullable ? "w-16" : "flex-1 sm:w-20 sm:flex-none")}>
      <Input
        type="number" inputMode="numeric" min={0} max={max} step={1}
        aria-label={label} disabled={edit.pending}
        value={draft ?? display}
        onValueChange={value => { setSaved(undefined); setDraft(value); }}
        onBlur={event => commit(event.currentTarget)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(null);
          }
        }}
        className={cn(
          "h-9 px-1 text-center tabular-nums pointer-coarse:min-h-11",
          clearToZero && !display && draft === null && "border-dashed",
        )}
      />
      <span role="status" className="pointer-events-none absolute -top-1.5 -right-1 rounded-full bg-card">
        {edit.pending ? <><Loader2 aria-hidden className="size-4 motion-safe:animate-spin" /><span className="sr-only">Saving {label}</span></>
          : saved === edit.state ? <><Check aria-hidden className="size-4 text-success" /><span className="sr-only">Saved {label}</span></> : null}
      </span>
    </span>
  );
}
