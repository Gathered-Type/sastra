import "server-only";

import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { uuidv7 } from "uuidv7";
import { z } from "zod";

import { asTeamRole } from "@/lib/auth/policy";
import { db } from "@/lib/db";
import { requestScheduledTick } from "@/lib/hosted/tick-request";
import { assistantMessages, assistantSettings } from "@/lib/db/schema/assistant";
import { user } from "@/lib/db/schema/auth";
import { assistantPersonalReminders as reminders } from "@/lib/db/schema/personal-reminders";
import { isValidTimeZone } from "@/lib/timezone";
import { ToolArgumentError } from "./agent-util";
import {
  readReminderEvidence, reminderEvidenceLabels, resolveReminderStage,
  type ReminderEvidence, type ReminderOwner, type ReminderReader,
} from "./personal-reminder-evidence";
import {
  nextReminderStatus, parsePersonalReminderTime, personalReminderActions, personalReminderKinds,
  personalReminderOutcome, personalReminderStatuses, type PersonalReminderTarget,
} from "./personal-reminder-state";
import type { ToolContext, ToolDef } from "./tools";

const CHECK_INTERVAL_MS = 15 * 60_000;
const BATCH_SIZE = 100;
const LIST_SIZE = 25;
const liveStatuses = ["active", "paused", "unavailable"] as const;
const enabledOwner = and(
  eq(user.isActive, true), eq(user.isBot, false), sql`coalesce(${assistantSettings.enabled}, true)`,
);

const createInput = z.strictObject({
  kind: z.enum(personalReminderKinds),
  note: z.string().trim().min(1).max(500).optional(),
  at: z.string().optional(),
  projectId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  stage: z.string().trim().min(1).max(150).optional(),
});
const manageInput = z.strictObject({ id: z.uuid(), action: z.enum(personalReminderActions) });
const listInput = z.strictObject({ status: z.enum(personalReminderStatuses).optional(), afterId: z.uuid().optional() });

type Reminder = typeof reminders.$inferSelect;

async function readOwner(reader: ReminderReader, id: string): Promise<ReminderOwner | null> {
  const [row] = await reader.select({ id: user.id, role: user.role, timezone: user.timezone })
    .from(user).leftJoin(assistantSettings, eq(assistantSettings.userId, user.id))
    .where(and(eq(user.id, id), enabledOwner)).limit(1);
  const role = asTeamRole(row?.role);
  return row && role ? { ...row, role } : null;
}

async function requireOwner(reader: ReminderReader, id: string) {
  const owner = await readOwner(reader, id);
  if (!owner) throw new ToolArgumentError("Personal reminders require an enabled Assistant account.");
  return owner;
}

function approvedAction(ctx: ToolContext) {
  if (!ctx.actionIdempotencyKey || !ctx.reviewedFingerprint || !z.uuid().safeParse(ctx.actionIdempotencyKey).success) {
    throw new ToolArgumentError("Review and approve the reminder change first.");
  }
  return ctx.actionIdempotencyKey;
}

function checkReview(ctx: ToolContext, fingerprint: string) {
  if (ctx.reviewedFingerprint !== fingerprint) {
    throw new ToolArgumentError("The reminder or its target changed. Review a fresh preview.");
  }
}

async function createPreview(reader: ReminderReader, owner: ReminderOwner, args: unknown) {
  const { kind, note, at, projectId, taskId, stage } = createInput.parse(args);
  const remindAt = at === undefined ? null : parsePersonalReminderTime(at, owner.timezone);
  if (at !== undefined && (!remindAt || remindAt <= new Date())) {
    throw new ToolArgumentError("Choose a future date or a future time with a UTC offset.");
  }
  if (stage && kind !== "translation_completed") throw new ToolArgumentError("A stage applies only to translation completion.");
  if (taskId && kind !== "date" && kind !== "task_completed") throw new ToolArgumentError("A task applies only to date and task reminders.");

  let target: PersonalReminderTarget;
  if (kind === "date") {
    if (!remindAt || !note) throw new ToolArgumentError("A dated reminder needs a date and a short note.");
    target = { kind, projectId, taskId };
  } else if (kind === "task_completed") {
    if (!taskId || projectId) throw new ToolArgumentError("Choose one exact task ID for a task completion reminder.");
    target = { kind, taskId };
  } else {
    if (!projectId) throw new ToolArgumentError("Choose one exact project for this reminder.");
    if (kind === "translation_completed") {
      const phaseId = await resolveReminderStage(reader, projectId, stage ?? "Translation");
      if (!phaseId) throw new ToolArgumentError("Choose an existing, uniquely named translation stage on this project.");
      target = { kind, projectId, phaseId };
    } else {
      target = { kind, projectId };
    }
  }

  const evidence = await readReminderEvidence(reader, owner, target);
  if (!evidence) throw new ToolArgumentError("The reminder target is unavailable or you lack access.");
  if (kind !== "date" && kind !== "funding_received" && !remindAt && evidence.recorded) {
    throw new ToolArgumentError(`${reminderEvidenceLabels[kind]} is already recorded for ${evidence.label}. ${evidence.href}`);
  }
  const zone = isValidTimeZone(owner.timezone) ? owner.timezone : "UTC";
  const when = remindAt && `${formatInTimeZone(remindAt, zone, "EEE, MMM d, yyyy 'at' HH:mm")} (${zone})`;
  const timing = kind === "date" ? `Remind me on ${when}` : when
    ? `Remind me on ${when} only if the record is still missing`
    : kind === "funding_received" ? "Remind me when a new project funding receipt is recorded"
      : "Remind me when this is recorded";
  const preview = [
    `Private Assistant reminder · ${reminderEvidenceLabels[kind]}`,
    evidence.label, evidence.href, timing, note,
  ].filter(Boolean).join("\n");
  return {
    target, note, remindAt, preview,
    fingerprint: JSON.stringify([owner.id, target, note, remindAt, evidence.label, evidence.href, zone]),
  };
}

function ownedReminder(userId: string, id: string) {
  return and(eq(reminders.userId, userId), eq(reminders.id, id));
}

async function managementPreview(reader: ReminderReader, owner: ReminderOwner, row: Reminder, action: z.infer<typeof manageInput>["action"]) {
  const status = nextReminderStatus(row.status, action);
  if (!status) throw new ToolArgumentError(`This reminder is ${row.status} and cannot be changed that way.`);
  const evidence = await readReminderEvidence(reader, owner, row.target);
  if (action === "resume" && !evidence) throw new ToolArgumentError("The reminder target is unavailable or you lack access.");
  const preview = [
    `${action[0].toUpperCase()}${action.slice(1)} private Assistant reminder`,
    reminderEvidenceLabels[row.target.kind], evidence?.label, evidence?.href,
    evidence ? row.note : "Target unavailable",
    row.remindAt ? `Scheduled for ${row.remindAt.toISOString()}` : null,
  ].filter(Boolean).join("\n");
  return { status, preview, fingerprint: JSON.stringify([owner.id, row.id, action, row.status, row.updatedAt, evidence?.href]) };
}

export const personalReminderTools: ToolDef[] = [
  {
    name: "create_personal_reminder",
    description: "Propose a one-time private reminder in the user's Assistant conversation. Use date for a time-only reminder, signed_mou or signed_license for a recorded signature, funding_received for a positive project ledger receipt, task_completed for one exact task, or translation_completed for all tasks in a translation stage. Omit at to watch for new evidence. Supply at with a condition to remind only if the evidence is missing on that date. Confirm ambiguous projects, tasks, agreements, and stages before proposing. This does not change shared work.",
    kind: "write", minRole: "member",
    parameters: {
      type: "object", required: ["kind"], additionalProperties: false,
      properties: {
        kind: { type: "string", enum: personalReminderKinds },
        note: { type: "string", minLength: 1, maxLength: 500, description: "Short reminder text. Required for a dated reminder." },
        at: { type: "string", description: "YYYY-MM-DD at 9 AM in the user's profile time zone, or an ISO date-time with UTC offset. Required for date." },
        projectId: { type: "string", description: "Exact project UUID for project-wide conditions or a dated reminder link." },
        taskId: { type: "string", description: "Exact task UUID for task completion or a dated reminder link." },
        stage: { type: "string", minLength: 1, maxLength: 150, description: "Exact name of the translation stage, if it differs from Translation." },
      },
    },
    preview: async (ctx, args) => {
      const owner = await requireOwner(db, ctx.userId);
      const review = await createPreview(db, owner, args);
      args.__fingerprint = review.fingerprint;
      return review.preview;
    },
    run: async (ctx, args) => {
      const id = approvedAction(ctx);
      const result = await db.transaction(async (tx) => {
        const owner = await requireOwner(tx, ctx.userId);
        // A retry returns the original private row even after it has fired.
        const [existing] = await tx.select({ id: reminders.id, status: reminders.status })
          .from(reminders).where(ownedReminder(owner.id, id)).limit(1);
        if (existing) return JSON.stringify(existing);
        const review = await createPreview(tx, owner, args);
        checkReview(ctx, review.fingerprint);
        await tx.insert(reminders).values({
          id, userId: owner.id, target: review.target, note: review.note,
          remindAt: review.remindAt, nextCheckAt: review.remindAt ?? new Date(),
        }).onConflictDoNothing({ target: reminders.id });
        const [saved] = await tx.select({ id: reminders.id, status: reminders.status })
          .from(reminders).where(ownedReminder(owner.id, id)).limit(1);
        if (!saved) throw new ToolArgumentError("Could not confirm that the reminder was saved.");
        return JSON.stringify(saved);
      });
      requestScheduledTick();
      return result;
    },
  },
  {
    name: "list_personal_reminders",
    description: "List the user's own private reminders and monitors with IDs, status, dates and accessible source links. Default lists active, paused and unavailable reminders. Use nextAfterId for the next page.",
    kind: "read", minRole: "member",
    parameters: {
      type: "object", additionalProperties: false,
      properties: {
        status: { type: "string", enum: personalReminderStatuses },
        afterId: { type: "string" },
      },
    },
    run: async (ctx, args) => {
      const { status, afterId } = listInput.parse(args);
      const owner = await requireOwner(db, ctx.userId);
      const rows = await db.select().from(reminders)
        .where(and(eq(reminders.userId, owner.id), status ? eq(reminders.status, status) : inArray(reminders.status, liveStatuses),
          afterId ? gt(reminders.id, afterId) : undefined))
        .orderBy(asc(reminders.id)).limit(LIST_SIZE + 1);
      const page = rows.slice(0, LIST_SIZE);
      const items = await Promise.all(page.map(async (row) => {
        const evidence = await readReminderEvidence(db, owner, row.target);
        return {
          id: row.id, kind: row.target.kind, status: row.status, remindAt: row.remindAt,
          targetAvailable: evidence !== null, targetLabel: evidence?.label, href: evidence?.href,
          note: evidence ? row.note : undefined,
        };
      }));
      return JSON.stringify({ reminders: items, nextAfterId: rows.length > LIST_SIZE ? page.at(-1)?.id : null });
    },
  },
  {
    name: "manage_personal_reminder",
    description: "Propose pausing, resuming or cancelling one of the user's private reminders. Resolve its exact ID using list_personal_reminders first.",
    kind: "write", minRole: "member",
    parameters: {
      type: "object", required: ["id", "action"], additionalProperties: false,
      properties: { id: { type: "string" }, action: { type: "string", enum: personalReminderActions } },
    },
    preview: async (ctx, args) => {
      const { id, action } = manageInput.parse(args);
      const owner = await requireOwner(db, ctx.userId);
      const [row] = await db.select().from(reminders).where(ownedReminder(owner.id, id)).limit(1);
      if (!row) throw new ToolArgumentError("Reminder not found.");
      const review = await managementPreview(db, owner, row, action);
      args.__fingerprint = review.fingerprint;
      return review.preview;
    },
    run: async (ctx, args) => {
      approvedAction(ctx);
      const { id, action } = manageInput.parse(args);
      const result = await db.transaction(async (tx) => {
        const owner = await requireOwner(tx, ctx.userId);
        const [row] = await tx.select().from(reminders).where(ownedReminder(owner.id, id)).for("update");
        if (!row) throw new ToolArgumentError("Reminder not found.");
        const review = await managementPreview(tx, owner, row, action);
        checkReview(ctx, review.fingerprint);
        const now = new Date();
        await tx.update(reminders).set({ status: review.status, updatedAt: now, nextCheckAt: row.remindAt ?? now })
          .where(ownedReminder(owner.id, id));
        return JSON.stringify({ id, status: review.status });
      });
      if (action === "resume") requestScheduledTick();
      return result;
    },
  },
];

function reminderMessage(row: Reminder, evidence: ReminderEvidence, outcome: "deliver_date" | "deliver_recorded" | "deliver_missing") {
  const condition = reminderEvidenceLabels[row.target.kind];
  const label = evidence.label ? ` for ${evidence.label}` : "";
  const title = outcome === "deliver_date" ? `Personal reminder${label}`
    : outcome === "deliver_missing" ? `${condition}${label} is still missing from Sastra.`
      : `${condition}${label} ${row.target.kind === "funding_received" ? "was newly recorded" : "is recorded"} in Sastra.`;
  return [title, row.note, evidence.href]
    .filter(Boolean).join("\n\n");
}

/** Check at most one batch per tick. Lock each row and commit its terminal
 * state with its chat message so concurrent ticks and retries cannot repost it. */
export async function runPersonalReminders(now: Date): Promise<number> {
  const due = and(eq(reminders.status, "active"), lte(reminders.nextCheckAt, now));
  const candidates = await db.select({ id: reminders.id }).from(reminders)
    .innerJoin(user, eq(user.id, reminders.userId))
    .leftJoin(assistantSettings, eq(assistantSettings.userId, user.id))
    .where(and(due, enabledOwner)).orderBy(asc(reminders.nextCheckAt), asc(reminders.id)).limit(BATCH_SIZE);
  let posted = 0;
  let failed = 0;
  for (const { id } of candidates) {
    try {
      posted += await db.transaction(async (tx) => {
        const [row] = await tx.select().from(reminders).where(and(eq(reminders.id, id), due))
          .for("update", { skipLocked: true });
        if (!row) return 0;
        const owner = await readOwner(tx, row.userId);
        if (!owner) return 0;
        const evidence = await readReminderEvidence(tx, owner, row.target, row.remindAt ? undefined : row.id);
        const outcome = personalReminderOutcome(row.target.kind, row.remindAt, now, evidence?.recorded ?? null);
        const where = ownedReminder(owner.id, id);
        if (outcome === "wait") {
          await tx.update(reminders).set({ nextCheckAt: row.remindAt ?? new Date(now.getTime() + CHECK_INTERVAL_MS) }).where(where);
          return 0;
        }
        if (outcome === "resolved" || outcome === "unavailable" || !evidence) {
          await tx.update(reminders).set({ status: outcome === "resolved" ? "resolved" : "unavailable", updatedAt: now }).where(where);
          return 0;
        }
        const messageId = uuidv7();
        await tx.insert(assistantMessages).values({ id: messageId, userId: owner.id, role: "assistant",
          content: reminderMessage(row, evidence, outcome), status: "complete" });
        await tx.update(reminders).set({ status: "delivered", updatedAt: now, deliveredMessageId: messageId }).where(where);
        return 1;
      });
    } catch {
      failed++;
      // Keep a repeatedly failing row from holding the front of the queue.
      await db.update(reminders).set({ nextCheckAt: new Date(now.getTime() + CHECK_INTERVAL_MS) })
        .where(and(eq(reminders.id, id), due)).catch(() => undefined);
    }
  }
  if (failed) throw new Error(`Could not evaluate ${failed} personal reminders. They will be retried.`);
  return posted;
}
