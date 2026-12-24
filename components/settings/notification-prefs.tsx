"use client";

import { SaveStatus } from "./save-status";

import { toast } from "sonner";
import { Mail } from "lucide-react";
import { useId, useMemo, useState } from "react";

import {
  setEmailPreference,
  updateEmailDeliverySettings,
} from "@/lib/notifications/actions";
import type { EmailDeliveryMode } from "@/lib/notifications/email-policy";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";

const replaceBoolean = (_current: boolean, next: boolean) => next;

type DeliveryState = {
  mode: EmailDeliveryMode;
  digestTimeMinutes: number;
};

const DELIVERY_OPTIONS: Array<{
  mode: EmailDeliveryMode;
  label: string;
  description: string;
}> = [
  {
    mode: "bundled",
    label: "Bundled",
    description: "Collect nearby updates and send them together about every five minutes.",
  },
  {
    mode: "daily",
    label: "Daily digest",
    description: "Send one weekday summary at the time you choose.",
  },
  {
    mode: "immediate",
    label: "Immediate",
    description: "Send each notification in its own email right away.",
  },
];

function minutesToTime(minutes: number) {
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function timeToMinutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return Math.min(1439, Math.max(0, (hour || 0) * 60 + (minute || 0)));
}

function updateDelivery(current: DeliveryState, next: Partial<DeliveryState>): DeliveryState {
  return { ...current, ...next };
}

function Toggle({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        <span className="block text-sm text-muted-foreground">{description}</span>
      </span>
      <Checkbox
        className="size-5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </label>
  );
}

export function NotificationPrefs({
  workflowOptIn,
  standupOptIn,
  emailDeliveryMode,
  emailDigestTimeMinutes,
  timezone,
}: {
  workflowOptIn: boolean;
  standupOptIn: boolean;
  emailDeliveryMode: EmailDeliveryMode;
  emailDigestTimeMinutes: number;
  timezone: string;
}) {
  const workflow = useOptimisticAction({ state: workflowOptIn, update: replaceBoolean });
  const standup = useOptimisticAction({ state: standupOptIn, update: replaceBoolean });
  const initialDelivery = useMemo(
    () => ({
      mode: emailDeliveryMode,
      digestTimeMinutes: emailDigestTimeMinutes,
    }),
    [emailDeliveryMode, emailDigestTimeMinutes]
  );
  const delivery = useOptimisticAction<DeliveryState, Partial<DeliveryState>>({
    state: initialDelivery,
    update: updateDelivery,
    getKey: change => change.mode ? "frequency" : "time",
  });

  const [saved, setSaved] = useState(false);
  const feedback = {
    onSuccess: () => setSaved(true),
    onError: () => setSaved(false),
  };
  const updateCategory = (category: "workflow" | "standup", value: boolean) => {
    const mutation = category === "workflow" ? workflow : standup;
    mutation.run(value, () => setEmailPreference(category, value), {
      ...feedback,
      errorMessage: "Could not save the email preference.",
    });
  };

  const [timeDraft, setTimeDraft] = useState<string | null>(null);
  const frequencyLabel = useId();
  const updateSchedule = (next: Partial<DeliveryState>) => {
    const optimistic = updateDelivery(delivery.state, next);
    delivery.run(
      next,
      () => updateEmailDeliverySettings(optimistic),
      {
        ...feedback,
        errorMessage: "Could not save the email schedule.",
        reconcile: (result, current) => result.ok && result.data ? result.data : current,
      }
    );
  };

  return (
    <Card>
      <CardContent className="space-y-5 py-4">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <Mail aria-hidden className="size-4" /> Notification email
            </p>
            <SaveStatus pending={delivery.pending || standup.pending || workflow.pending} saved={saved && timeDraft === null} />
          </div>
          <p className="text-sm text-muted-foreground">
            Choose how often you get email updates. This schedule doesn’t affect
            in-app alerts, push notifications, account emails or messages people send directly.
          </p>
        </div>

        {/* A click on a frequency also blurs the time field. Keep that click available while the time saves. */}
        <fieldset className="space-y-2" disabled={delivery.isPending("frequency")}>
          <legend id={frequencyLabel} className="text-sm font-medium">Email frequency</legend>
          <RadioGroup
            aria-labelledby={frequencyLabel}
            name="email-delivery-mode"
            className="sm:grid-cols-3"
            value={delivery.state.mode}
            onValueChange={(mode) => { if (mode) updateSchedule({ mode }); }}
          >
            {DELIVERY_OPTIONS.map((option) => (
              <label
                key={option.mode}
                className="flex min-h-24 cursor-pointer items-start gap-2.5 rounded-xl p-3 ring-1 ring-foreground/10 transition-colors hover:bg-muted/40 has-data-checked:bg-primary/5 has-data-checked:ring-primary/40"
              >
                <RadioGroupItem value={option.mode} className="mt-0.5" />
                <span>
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {option.description}
                  </span>
                </span>
              </label>
            ))}
          </RadioGroup>
          <p className="text-xs text-muted-foreground">
            Direct @mention emails are sent right away when workflow emails are on.
          </p>
        </fieldset>

        {delivery.state.mode === "daily" ? (
          <div className="grid gap-1.5 border-t pt-4 sm:max-w-xs">
            <Label htmlFor="email-digest-time">Weekday digest time</Label>
            <Input
              id="email-digest-time"
              type="time"
              value={timeDraft ?? minutesToTime(delivery.state.digestTimeMinutes)}
              disabled={delivery.pending}
              onValueChange={setTimeDraft}
              onKeyDown={event => {
                if (event.key === "Enter") event.currentTarget.blur();
                if (event.key === "Escape") setTimeDraft(null);
              }}
              onBlur={event => {
                setTimeDraft(null);
                const input = event.currentTarget;
                if (!input.value || !input.validity.valid) {
                  toast.error("Enter a complete time. Your previous digest time was kept.");
                  return;
                }
                const digestTimeMinutes = timeToMinutes(input.value);
                if (digestTimeMinutes !== delivery.state.digestTimeMinutes) updateSchedule({ digestTimeMinutes });
              }}
            />
            <p className="text-xs text-muted-foreground">
              Monday–Friday in {timezone}. Changes save when you leave the field.
            </p>
          </div>
        ) : null}

        <div className="divide-y border-t pt-1">
          <Toggle
            label="Workflow emails"
            description="Assignments, task readiness and deadlines, mentions, replies, approvals, and weekly deadline summaries."
            checked={workflow.state}
            onChange={(value) => updateCategory("workflow", value)}
            disabled={workflow.pending}
          />
          <Toggle
            label="Standup digest emails"
            description="Completed standup summaries. Standup reminders stay in-app and push-only."
            checked={standup.state}
            onChange={(value) => updateCategory("standup", value)}
            disabled={standup.pending}
          />
        </div>
      </CardContent>
    </Card>
  );
}
