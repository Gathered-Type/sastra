"use client";

import { useSettingsDraft } from "./save-status";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BellRing } from "lucide-react";

import { updatePushSchedule } from "@/lib/notifications/actions";
import { EnablePushFlow } from "@/components/pwa/enable-push-flow";
import { PushDevices, type PushDevice } from "@/components/settings/push-devices";
import { TestPushButton } from "@/components/settings/test-push-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HelpTip } from "@/components/ui/help-tip";

type Mode = "off" | "quiet" | "work";

const modeLabels = {
  off: "Always (no schedule)",
  quiet: "Quiet hours — silence a window",
  work: "Only during work hours",
};

function minutesToHHMM(m: number) {
  const h = Math.floor(m / 60) % 24;
  const min = m % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
function hhmmToMinutes(s: string) {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}
function toLocalInput(d: Date | null) {
  if (!d) return "";
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60_000).toISOString().slice(0, 16);
}

const MODE_HINT: Record<Mode, string> = {
  off: "Push can arrive any time of day (in-app and email are unaffected).",
  quiet: "Push is held during this window each day, in your profile timezone.",
  work: "Push is only sent during your work hours, in your profile timezone.",
};

export function PushSettings({
  schedule,
  devices,
}: {
  schedule: {
    mode: Mode;
    quietHoursStart: number;
    quietHoursEnd: number;
    workHoursStart: number;
    workHoursEnd: number;
    pushOnlyWhenActive: boolean;
    pushReviewSuggestions: boolean;
    pushPausedUntil: string | null; // ISO
  };
  devices: PushDevice[];
}) {
  const draft = useSettingsDraft(
    {
      mode: schedule.mode,
      qhStart: minutesToHHMM(schedule.quietHoursStart),
      qhEnd: minutesToHHMM(schedule.quietHoursEnd),
      whStart: minutesToHHMM(schedule.workHoursStart),
      whEnd: minutesToHHMM(schedule.workHoursEnd),
      onlyActive: schedule.pushOnlyWhenActive,
      reviewSuggestions: schedule.pushReviewSuggestions,
      pausedUntil: toLocalInput(schedule.pushPausedUntil ? new Date(schedule.pushPausedUntil) : null),
    },
    ({ qhStart, qhEnd, whStart, whEnd, pausedUntil }) => {
      if (!qhStart || !qhEnd || !whStart || !whEnd) return "Enter a complete time to save this schedule.";
      if (pausedUntil && !Number.isFinite(Date.parse(pausedUntil))) return "Enter a valid pause date and time.";
    },
    async (value) => {
      await updatePushSchedule({
        mode: value.mode,
        quietHoursStart: hhmmToMinutes(value.qhStart),
        quietHoursEnd: hhmmToMinutes(value.qhEnd),
        workHoursStart: hhmmToMinutes(value.whStart),
        workHoursEnd: hhmmToMinutes(value.whEnd),
        pushOnlyWhenActive: value.onlyActive,
        pushReviewSuggestions: value.reviewSuggestions,
        pushPausedUntil: value.pausedUntil ? new Date(value.pausedUntil).toISOString() : null,
      });
    },
  );
  const { mode, qhStart, qhEnd, whStart, whEnd, onlyActive, reviewSuggestions, pausedUntil } = draft.value;

  return (
    <Card>
      <CardContent className="space-y-5 py-4">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <BellRing className="size-4" />
            Push notifications
          </p>
          <p className="text-sm text-muted-foreground">
            Get notified on this device even when the app is closed.
          </p>
        </div>

        <div className="space-y-3 border-t pt-4">
          <Label className="text-sm font-medium">What to send</Label>
          <label className="flex items-start gap-2 text-sm pointer-coarse:min-h-11">
            <Checkbox
              className="mt-0.5"
              checked={reviewSuggestions}
              onCheckedChange={reviewSuggestions => draft.change({ reviewSuggestions })}
            />
            <span>
              Correspondence review suggestions
              <span className="block text-xs text-muted-foreground">
                Possible projects, counterparties, and grant reminders stay on
                Home and in the app when this is off.
              </span>
            </span>
          </label>
        </div>

        <div className="space-y-3 border-t pt-4">
          <div className="grid gap-1">
            <Label htmlFor="push-mode" className="flex items-center gap-1.5 text-sm font-medium">
              When to send push
              <HelpTip label="About the push schedule">
                Controls when push notifications can arrive, in your profile
                timezone. In-app and email are unaffected.
              </HelpTip>
            </Label>
            <Select<Mode> value={mode} onValueChange={next => {
              if (next) draft.change({
                mode: next,
                qhStart: qhStart || minutesToHHMM(schedule.quietHoursStart),
                qhEnd: qhEnd || minutesToHHMM(schedule.quietHoursEnd),
                whStart: whStart || minutesToHHMM(schedule.workHoursStart),
                whEnd: whEnd || minutesToHHMM(schedule.workHoursEnd),
              });
            }}>
              <SelectTrigger id="push-mode" className="w-full sm:max-w-xs">
                <SelectValue>{(value: Mode | null) => modeLabels[value ?? "off"]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(["off", "quiet", "work"] as const).map(key =>
                  <SelectItem key={key} value={key}>{modeLabels[key]}</SelectItem>
                )}
              </SelectContent>
            </Select>
          </div>

          {mode === "quiet" ? (
            <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
              <div className="grid gap-1">
                <Label htmlFor="push-qhStart" className="text-xs text-muted-foreground">Quiet from</Label>
                <Input
                  type="time"
                  id="push-qhStart"
                  value={qhStart}
                  onValueChange={qhStart => draft.change({ qhStart }, 800)}
                  onBlur={draft.flush}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="push-qhEnd" className="text-xs text-muted-foreground">Quiet to</Label>
                <Input
                  type="time"
                  id="push-qhEnd"
                  value={qhEnd}
                  onValueChange={qhEnd => draft.change({ qhEnd }, 800)}
                  onBlur={draft.flush}
                />
              </div>
            </div>
          ) : null}

          {mode === "work" ? (
            <div className="grid grid-cols-2 gap-3 sm:max-w-xs">
              <div className="grid gap-1">
                <Label htmlFor="push-whStart" className="text-xs text-muted-foreground">Work starts</Label>
                <Input
                  type="time"
                  id="push-whStart"
                  value={whStart}
                  onValueChange={whStart => draft.change({ whStart }, 800)}
                  onBlur={draft.flush}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="push-whEnd" className="text-xs text-muted-foreground">Work ends</Label>
                <Input
                  type="time"
                  id="push-whEnd"
                  value={whEnd}
                  onValueChange={whEnd => draft.change({ whEnd }, 800)}
                  onBlur={draft.flush}
                />
              </div>
            </div>
          ) : null}

          <p className="text-xs text-muted-foreground">{MODE_HINT[mode]}</p>

          <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
            <Checkbox
              checked={onlyActive}
              onCheckedChange={onlyActive => draft.change({ onlyActive })}
            />
            Only send push while I&apos;m active in the app
            <HelpTip label="About active-only push">
              Holds push while you&apos;re marked away or offline, and resumes when
              you&apos;re active again.
            </HelpTip>
          </label>

          <div className="grid gap-1 sm:max-w-xs">
            <Label htmlFor="pause-push" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Pause push until (out of office)
              <HelpTip label="About pausing">
                Silences all push until this time — handy for time off. Clear it to
                resume.
              </HelpTip>
            </Label>
            <Input
              type="datetime-local"
              value={pausedUntil}
              id="pause-push"
              onChange={event => {
                if (!event.target.validity.badInput) draft.change({ pausedUntil: event.target.value }, 800);
              }}
              onBlur={draft.flush}
            />
          </div>

          {draft.status}
        </div>

        {devices.length > 0 ? (
          <div className="space-y-3 border-t pt-4">
            <PushDevices devices={devices} />
            <TestPushButton />
          </div>
        ) : null}

        <section className="space-y-3 border-t pt-4" aria-labelledby="push-device-heading">
          <h2 id="push-device-heading" className="text-sm font-medium">This device</h2>
          <EnablePushFlow variant="settings" />
        </section>
      </CardContent>
    </Card>
  );
}
