"use client";

import { SaveStatus } from "./save-status";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Sparkles } from "lucide-react";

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
const TEAMMATE_PACES = [
  { value: "0", label: "Off" },
  { value: "1", label: "One per workday" },
  { value: "2", label: "Two per workday" },
] as const;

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

type PreferenceChange = (current: MorningSummaryPreferences) => MorningSummaryPreferences;
const applyChange = (current: MorningSummaryPreferences, change: PreferenceChange) => change(current);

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
  const prefs = useOptimisticAction({ state: source, update: applyChange });
  const saveQueue = useRef<Promise<MorningSummaryPreferences> | null>(null);
  const [saved, setSaved] = useState(false);
  const minute = useSyncExternalStore(noSubscription, currentMinute, noMinuteOnServer);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTime = useRef<(() => void) | null>(null);
  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const workspaceStart = minutesToTime(workspace.workHoursStart);
  const value = prefs.state;
  const latestValue = useRef(value);
  const time = timeDraft ?? value.time ?? workspaceStart;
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
    flushTime.current?.();
  }, []);

  useLayoutEffect(() => {
    latestValue.current = value;
  }, [value]);

  const save = (change: PreferenceChange) => {
    // Each request writes the whole record, so apply edits to the last successful save.
    const previous = saveQueue.current ?? Promise.resolve(latestValue.current);
    const request = previous.then(async (current) => {
      const next = change(current);
      if (next !== current) await setMorningSummaryPreferences(next);
      return next;
    });
    const settled = request.catch(() => previous);
    saveQueue.current = settled;
    setSaved(false);
    prefs.run(change, () => request, {
      errorMessage: "Couldn't save the morning summary. Check your internet and try again.",
      onSuccess: () => setSaved(true),
      onError: () => setSaved(false),
      reconcile: (next) => next,
    });
    void settled.then(() => {
      if (saveQueue.current === settled) saveQueue.current = null;
    });
  };

  // Each typed digit completes a valid time, so wait for a pause before saving.
  const saveTime = (nextTime: string | null) => {
    if (timer.current) clearTimeout(timer.current);
    flushTime.current = null;
    setTimeDraft(nextTime);
    if (!nextTime) return;
    flushTime.current = () => {
      if (timer.current) clearTimeout(timer.current);
      flushTime.current = null;
      setTimeDraft(null);
      save((current) => {
        const time = nextTime === workspaceStart && current.timeZone === "workspace" ? null : nextTime;
        return time === current.time ? current : { ...current, time };
      });
    };
    timer.current = setTimeout(() => flushTime.current?.(), 600);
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
            onCheckedChange={(enabled) => save((current) => ({ ...current, enabled }))}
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
                    if (next === "workspace" || next === "profile") {
                      save((current) => ({ ...current, timeZone: next }));
                    }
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

            <Field onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) flushTime.current?.();
            }}>
              <FieldLabel>Time</FieldLabel>
              <TimeInput className="max-w-40" value={time} onValueChange={saveTime} />
              <FieldDescription>
                {workDaysLabel(workspace.workDays)}, in {placeName(zone)} time.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel>Older teammate requests</FieldLabel>
              <FieldDescription>
                Review undated requests from teammates after the work that’s due.
              </FieldDescription>
              <RadioGroup
                name="morning-summary-teammate-pace"
                value={String(value.teammatePace ?? 0)}
                className="sm:grid-cols-3"
                onValueChange={(next) => {
                  if (next === "0" || next === "1" || next === "2") {
                    save((current) => ({ ...current, teammatePace: Number(next) }));
                  }
                }}
              >
                {TEAMMATE_PACES.map((option) => (
                  <label
                    key={option.value}
                    className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 ring-1 ring-foreground/10 transition-colors hover:bg-muted/40 has-data-checked:bg-primary/5 has-data-checked:ring-primary/40"
                  >
                    <RadioGroupItem value={option.value} />
                    <span className="text-sm font-medium">{option.label}</span>
                  </label>
                ))}
              </RadioGroup>
            </Field>

            <Field orientation="horizontal" className="items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <FieldLabel>Weekly review</FieldLabel>
                <FieldDescription>
                  {workspace.workDays.includes(5) ? "On Fridays" : "On your last workday of the week"},
                  see what you finished, what’s waiting, and what’s in Later.
                </FieldDescription>
              </div>
              <Switch
                checked={value.weeklyReview ?? false}
                onCheckedChange={(weeklyReview) => save((current) => ({ ...current, weeklyReview }))}
              />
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
          <SaveStatus pending={prefs.pending || timeDraft !== null} saved={saved} />
        </div>
      </CardContent>
    </Card>
  );
}
