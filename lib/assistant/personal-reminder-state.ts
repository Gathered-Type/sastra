import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { isValidTimeZone } from "@/lib/timezone";

export const personalReminderKinds = [
  "date", "signed_mou", "signed_license", "funding_received", "task_completed", "translation_completed",
] as const;

export type PersonalReminderTarget =
  | { kind: "date"; projectId?: string; taskId?: string }
  | { kind: "signed_mou" | "signed_license" | "funding_received"; projectId: string }
  | { kind: "task_completed"; taskId: string }
  | { kind: "translation_completed"; projectId: string; phaseId: string };

export const personalReminderStatuses = ["active", "paused", "unavailable", "cancelled", "delivered", "resolved"] as const;
export type PersonalReminderStatus = (typeof personalReminderStatuses)[number];
export const personalReminderActions = ["pause", "resume", "cancel"] as const;

export function nextReminderStatus(
  status: PersonalReminderStatus,
  action: (typeof personalReminderActions)[number],
): PersonalReminderStatus | null {
  if (action === "pause" && status === "active") return "paused";
  if (action === "resume" && (status === "paused" || status === "unavailable")) return "active";
  if (action === "cancel" && (status === "active" || status === "paused" || status === "unavailable")) return "cancelled";
  return null;
}

const remindAtInput = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

/** Freeze date-only requests at 9 a.m. in the owner's profile time zone. */
export function parsePersonalReminderTime(input: string, timeZone: string): Date | null {
  if (!remindAtInput.safeParse(input).success) return null;
  if (input.includes("T")) return new Date(input);
  if (!isValidTimeZone(timeZone)) return null;
  const localTime = `${input}T09:00:00`;
  const date = fromZonedTime(localTime, timeZone);
  // Some time-zone changes skipped an entire local date.
  return formatInTimeZone(date, timeZone, "yyyy-MM-dd'T'HH:mm:ss") === localTime ? date : null;
}

export function personalReminderOutcome(
  kind: PersonalReminderTarget["kind"],
  remindAt: Date | null,
  now: Date,
  evidence: boolean | null,
): "wait" | "unavailable" | "resolved" | "deliver_date" | "deliver_recorded" | "deliver_missing" {
  if (evidence === null) return "unavailable";
  if (remindAt && now < remindAt) return "wait";
  if (kind === "date") return "deliver_date";
  if (remindAt) return evidence ? "resolved" : "deliver_missing";
  return evidence ? "deliver_recorded" : "wait";
}
