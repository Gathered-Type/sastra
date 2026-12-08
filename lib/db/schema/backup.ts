import { bigint, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * One row for the whole installation. A missing row means the defaults:
 * monthly, keep 12 copies. There is no foreign key, so removing a person
 * cannot block backups.
 */
export const databaseBackupSettings = pgTable("database_backup_settings", {
  id: text("id").primaryKey().default("default"),
  frequency: text("frequency")
    .$type<"off" | "daily" | "weekly" | "monthly">()
    .notNull()
    .default("monthly"),
  retention: integer("retention").notNull().default(12),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  updatedBy: text("updated_by"),
});

/** One attempt to copy the whole database. The object key is never shown in full. */
export const databaseBackupRuns = pgTable(
  "database_backup_runs",
  {
    id: uuid("id").primaryKey(),
    trigger: text("trigger").$type<"schedule" | "manual">().notNull(),
    status: text("status").$type<"running" | "succeeded" | "failed">().notNull(),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    finishedAt: timestamp("finished_at"),
    sizeBytes: bigint("size_bytes", { mode: "number" }),
    objectKey: text("object_key"),
    error: text("error"),
    warning: text("warning"),
    startedBy: text("started_by"),
  },
  (table) => [index("database_backup_runs_started_at_idx").on(table.startedAt)],
);
