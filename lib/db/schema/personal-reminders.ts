import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { PersonalReminderStatus, PersonalReminderTarget } from "@/lib/assistant/personal-reminder-state";
import { assistantMessages } from "./assistant";
import { user } from "./auth";

export const assistantPersonalReminders = pgTable("assistant_personal_reminders", {
  // The approved assistant action ID is also the reminder's creation key.
  id: uuid("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // Retain the identity even if the source record is removed. Access is checked
  // on each read and evaluation, so deletion cannot turn a monitor into a timer.
  target: jsonb("target").$type<PersonalReminderTarget>().notNull(),
  note: text("note"),
  // A date target always has a time. A condition with a time checks for absence.
  remindAt: timestamp("remind_at", { withTimezone: true }),
  status: text("status").$type<PersonalReminderStatus>().notNull().default("active"),
  nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull(),
  deliveredMessageId: uuid("delivered_message_id").references(() => assistantMessages.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("assistant_personal_reminders_owner_idx").on(table.userId, table.id),
  index("assistant_personal_reminders_due_idx")
    .on(table.nextCheckAt, table.id)
    .where(sql`${table.status} = 'active'`),
]);
