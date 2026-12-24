"use client";

import * as React from "react";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Stepper, type StepperStep } from "@/components/ui/stepper";
import { cn } from "@/lib/utils";

export type GuidedStep = StepperStep & {
  /** Content for this step. */
  content: React.ReactNode;
  /** Label for the button that advances from this step. */
  nextLabel?: string;
  /** Block advancing until true (e.g. required fields filled). */
  canContinue?: boolean;
};

/**
 * Wizard controller: one topic per step, visible progress, back-navigation
 * without data loss, an always-visible escape hatch, and a context-specific
 * final button label. Generalizes the hand-rolled two-step flows in the app.
 * Keep flows under ~10 steps.
 */
export function GuidedSteps({
  steps,
  onFinish,
  confirmLabel,
  finishing = false,
  onSkip,
  skipLabel = "Skip guided setup",
  current: controlledCurrent,
  onCurrentChange,
  keepMounted = false,
  scrollOnChange = false,
  footerClassName,
  className,
}: {
  steps: GuidedStep[];
  onFinish: () => void;
  confirmLabel?: string;
  finishing?: boolean;
  onSkip?: () => void;
  skipLabel?: string;
  current?: number;
  onCurrentChange?: (index: number) => void;
  /**
   * Render every step's content at once (hiding all but the current one) so
   * inputs stay mounted. Required when the steps are fields of one real form.
   */
  keepMounted?: boolean;
  /**
   * Bring the top of the steps back into view when the step changes. Use it
   * for long inline steps, where the buttons sit far below the progress bar.
   */
  scrollOnChange?: boolean;
  /** Extra classes for the Back / Continue row, for example to pin it in a dialog. */
  footerClassName?: string;
  className?: string;
}) {
  const [internal, setInternal] = React.useState(0);
  const current = controlledCurrent ?? internal;
  const setCurrent = React.useCallback(
    (index: number) => {
      const clamped = Math.min(Math.max(index, 0), steps.length - 1);
      onCurrentChange?.(clamped);
      if (controlledCurrent === undefined) setInternal(clamped);
    },
    [controlledCurrent, onCurrentChange, steps.length]
  );

  React.useEffect(() => {
    if (process.env.NODE_ENV !== "production" && steps.length > 9) {
      console.warn(
        `GuidedSteps has ${steps.length} steps; keep guided flows under 10.`
      );
    }
  }, [steps.length]);

  const rootRef = React.useRef<HTMLDivElement>(null);
  const shownStep = React.useRef(current);
  React.useEffect(() => {
    if (shownStep.current === current) return;
    shownStep.current = current;
    const node = rootRef.current;
    if (!scrollOnChange || !node) return;
    if (node.getBoundingClientRect().top < 0) {
      node.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [current, scrollOnChange]);

  const step = steps[current];
  const isLast = current === steps.length - 1;
  const canContinue = step?.canContinue !== false && !finishing;

  const goNext = () => {
    if (!canContinue) return;
    if (isLast) onFinish();
    else setCurrent(current + 1);
  };

  return (
    <div ref={rootRef} className={cn("@container/steps scroll-mt-32 space-y-6", className)}>
      <span className="sr-only" aria-live="polite" aria-atomic="true">Step {current + 1} of {steps.length}. {step?.label}</span>
      <Stepper steps={steps} current={current} onStepClick={finishing ? undefined : setCurrent} />

      {keepMounted ? (
        steps.map((s, i) => (
          <div key={s.key} hidden={i !== current} className="min-w-0">
            {s.content}
          </div>
        ))
      ) : (
        <div className="min-w-0">{step?.content}</div>
      )}

      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t pt-4 @min-[28rem]/steps:grid-cols-[auto_minmax(0,1fr)_auto]",
          footerClassName
        )}
      >
        {current > 0 ? (
          <Button
            type="button"
            variant="ghost"
            className="col-start-1 row-start-1 justify-self-start"
            onClick={() => setCurrent(current - 1)}
            disabled={finishing}
          >
            <ArrowLeft className="size-4" />
            Back
          </Button>
        ) : null}
        {onSkip ? (
          <Button
            type="button"
            variant="link"
            className="col-span-2 col-start-1 row-start-2 justify-self-start px-1 text-muted-foreground @min-[28rem]/steps:col-span-1 @min-[28rem]/steps:col-start-2 @min-[28rem]/steps:row-start-1"
            onClick={onSkip}
            disabled={finishing}
          >
            {skipLabel}
          </Button>
        ) : null}
        <Button
          type="button"
          className="col-start-2 row-start-1 justify-self-end @min-[28rem]/steps:col-start-3"
          data-agent-confirm={isLast ? confirmLabel : undefined}
          onClick={goNext}
          disabled={!canContinue}
        >
          {finishing && isLast ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              Working…
            </>
          ) : (
            <>
              {step?.nextLabel ?? (isLast ? "Finish" : "Continue")}
              {!isLast ? <ArrowRight className="size-4" /> : null}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
