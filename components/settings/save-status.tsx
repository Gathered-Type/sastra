"use client";

import { Check, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export function SaveStatus({ pending, saved, error, retry }: {
  pending: boolean;
  saved?: boolean;
  error?: string;
  retry?: () => void;
}) {
  return (
    <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span role="status" aria-atomic="true" className={error ? "text-destructive" : "inline-flex items-center gap-1.5 text-muted-foreground"}>
        {error || (pending ? (
          <><Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />Saving…</>
        ) : saved ? (
          <><Check aria-hidden className="size-3.5 text-success" />Saved</>
        ) : "Saves automatically")}
      </span>
      {error && retry ? <Button variant="outline" size="sm" type="button" onClick={retry}>Retry</Button> : null}
    </div>
  );
}

type Feedback = { pending: boolean; saved?: boolean; error?: string; canRetry?: boolean };

// Each write replaces a whole preference group. Keep only the newest waiting
// draft and never let a stale response clear its pending or error indicator.
export function useSettingsDraft<T extends object>(
  initial: T,
  validate: (value: T) => string | undefined,
  persist: (value: T) => Promise<void>,
) {
  const [value, setValue] = useState(initial);
  const [feedback, setFeedback] = useState<Feedback>({ pending: false });
  const current = useRef(initial);
  const confirmed = useRef(initial);
  const queued = useRef<(() => void) | null>(null);
  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!busy.current) queued.current?.();
  }

  function schedule(next: T, delay: number) {
    if (timer.current) clearTimeout(timer.current);
    current.current = next;
    setValue(next);
    setFeedback({ pending: true });
    queued.current = async () => {
      queued.current = null;
      const error = validate(next);
      if (error) {
        setFeedback({ pending: false, error });
        return;
      }
      busy.current = true;
      try {
        if (Object.keys(next).some(k => next[k as keyof T] !== confirmed.current[k as keyof T])) {
          await persist(next);
          confirmed.current = next;
        }
        if (current.current === next) setFeedback({ pending: false, saved: true });
      } catch {
        if (current.current === next) setFeedback({
          pending: false, error: "Changes weren’t saved. Your edits are still here.", canRetry: true,
        });
      } finally {
        busy.current = false;
        if (!timer.current) flush();
      }
    };
    if (delay) timer.current = setTimeout(flush, delay);
    else flush();
  }

  useEffect(() => {
    function onHidden() {
      if (document.visibilityState === "hidden") flush();
    }
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      flush();
    };
  }, []);

  useEffect(() => {
    if (!feedback.pending && !feedback.error) return;
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [feedback.pending, feedback.error]);

  return {
    value,
    change: (patch: Partial<T>, delay = 0) => schedule({ ...current.current, ...patch }, delay),
    flush,
    status: <SaveStatus {...feedback} retry={feedback.canRetry ? () => schedule(current.current, 0) : undefined} />,
  };
}
