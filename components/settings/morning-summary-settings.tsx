"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Check, Loader2, Sparkles } from "lucide-react";

import { setMorningSummaryPreferences } from "@/lib/assistant/actions";
import {
  morningSummaryScheduleFor,
  nextMorningSummaryStart,
} from "@/lib/assistant/morning-summary-compose";
import type { MorningSummaryPreferences } from "@/lib/assistant/morning-summary";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { TimeInput } from "@/components/ui/time-input";

type Workspace = {
  timezone: string;
  workDays: number[];
  workHoursStart: number;
  workHoursEnd: number;
};

const noSubscription = () => () => {};
const currentMinute = () => Math.floor(Date.now() / 60_000);
// The server's clock and locale must not render this text, or hydration fails.
const noMinuteOnServer = () => null;

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function minutesToTime(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function workDaysLabel(days: number[]) {
  const sorted = [...days].sort((a, b) => a - b);
  const contiguous = sorted.every((day, index) => index === 0 || day === sorted[index - 1] + 1);
  if (sorted.length > 2 && contiguous) {
    return `${DAY_NAMES[sorted[0]]} to ${DAY_NAMES[sorted[sorted.length - 1]]}`;
  }
  return sorted.map((day) => DAY_NAMES[day]).join(", ");
}

function clockLabel(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2000, 0, 1, hours, minutes)));
}

function placeName(timeZone: string) {
  return timeZone.split("/").pop()?.replace(/_/g, " ") ?? timeZone;
}

const replace = (_current: MorningSummaryPreferences, next: MorningSummaryPreferences) => next;

/**
 * Each change saves at once. There is no Save button, so the section says so
 * and shows Saving… and Saved, and the next delivery confirms the effect.
 */
export function MorningSummarySettings({
  initial,
  workspace,
  profileTimeZone,
}: {
  initial: MorningSummaryPreferences;
  workspace: Workspace;
  profileTimeZone: string;
}) {
  const source = useMemo(() => initial, [initial]);
  const prefs = useOptimisticAction({ state: source, update: replace });
  const [saved, setSaved] = useState(false);
  const minute = useSyncExternalStore(noSubscription, currentMinute, noMinuteOnServer);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceStart = minutesToTime(workspace.workHoursStart);
  const value = prefs.state;
  const time = value.time ?? workspaceStart;
  const sameZone = profileTimeZone === workspace.timezone;
  const zone = value.timeZone === "profile" && !sameZone ? profileTimeZone : workspace.timezone;

  const nextAt = useMemo(() => {
    if (minute === null || !value.enabled) return null;
    const schedule = morningSummaryScheduleFor({
      preference: value.timeZone,
      profileTimeZone,
      time,
      workspace,
    });
    return nextMorningSummaryStart(new Date(minute * 60_000), schedule);
  }, [minute, value.enabled, value.timeZone, time, profileTimeZone, workspace]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const save = (next: MorningSummaryPreferences) => {
    setSaved(false);
    prefs.run(next, () => setMorningSummaryPreferences(next), {
      errorMessage: "Couldn't save the morning summary. Check your internet and try again.",
      onSuccess: () => setSaved(true),
    });
  };

  // Each typed digit completes a valid time, so wait for a pause before saving.
  const saveTime = (nextTime: string | null) => {
    if (!nextTime) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const stored =
        nextTime === workspaceStart && value.timeZone === "workspace" ? null : nextTime;
      if (stored !== value.time) save({ ...value, time: stored });
    }, 600);
  };

  const nextLabel = nextAt
    ? new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
        timeZone: zone,
      }).format(nextAt)
    : null;

  return (
    <Card>
      <CardContent className="space-y-5 py-4">
        <Field orientation="horizontal" className="items-start justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <FieldLabel className="gap-1.5">
              <Sparkles aria-hidden className="size-4" />
              Send me a morning summary
            </FieldLabel>
            <FieldDescription>
              At the start of your work day, the assistant writes to you in its chat. It lists
              replies you owe, follow-ups due, and tasks due, and only writes when something
              needs you.
            </FieldDescription>
          </div>
          <Switch
            checked={value.enabled}
            onCheckedChange={(enabled) => save({ ...value, enabled })}
          />
        </Field>

        {value.enabled ? (
          <div className="space-y-5 border-t pt-4">
            {sameZone ? null : (
              <Field>
                <FieldLabel>Timezone</FieldLabel>
                <RadioGroup
                  name="morning-summary-timezone"
                  className="sm:grid-cols-2"
                  value={value.timeZone}
                  onValueChange={(next) => {
                    if (next === "workspace" || next === "profile") save({ ...value, timeZone: next });
                  }}
                >
                  {(
                    [
                      {
                        value: "workspace",
                        title: "Workspace timezone",
                        detail: `${placeName(workspace.timezone)} (${workspace.timezone}), the team's work day`,
                      },
                      {
                        value: "profile",
                        title: "My timezone",
                        detail: `${placeName(profileTimeZone)} (${profileTimeZone}), from Timezone above`,
                      },
                    ] as const
                  ).map((option) => (
                    <label
                      key={option.value}
                      className="flex min-h-16 cursor-pointer items-start gap-2.5 rounded-xl p-3 ring-1 ring-foreground/10 transition-colors hover:bg-muted/40 has-data-checked:bg-primary/5 has-data-checked:ring-primary/40"
                    >
                      <RadioGroupItem value={option.value} className="mt-0.5" />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{option.title}</span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                          {option.detail}
                        </span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </Field>
            )}

            <Field>
              <FieldLabel>Time</FieldLabel>
              <TimeInput className="max-w-40" value={time} onValueChange={saveTime} />
              <FieldDescription>
                {workDaysLabel(workspace.workDays)}, in {placeName(zone)} time.
              </FieldDescription>
            </Field>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
          <p>
            {value.enabled
              ? nextLabel
                ? `Next summary: ${nextLabel} at ${clockLabel(time)}, if something needs you.`
                : "Working out the next summary…"
              : "Morning summaries are off."}
          </p>
          <p role="status" aria-live="polite" className="inline-flex items-center gap-1">
            {prefs.pending ? (
              <>
                <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
                Saving…
              </>
            ) : saved ? (
              <>
                <Check aria-hidden className="size-3.5 text-success" />
                Saved
              </>
            ) : (
              "Changes save automatically."
            )}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
