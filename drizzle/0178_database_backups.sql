CREATE TABLE "database_backup_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"finished_at" timestamp,
	"size_bytes" bigint,
	"object_key" text,
	"error" text,
	"warning" text,
	"started_by" text
);
--> statement-breakpoint
CREATE TABLE "database_backup_settings" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"retention" integer DEFAULT 12 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text
);
--> statement-breakpoint
CREATE INDEX "database_backup_runs_started_at_idx" ON "database_backup_runs" USING btree ("started_at");