CREATE TABLE "email_reply_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"source_message_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"summary" text NOT NULL,
	"evidence" text NOT NULL,
	"counterparty_email" text,
	"owner_user_id" text,
	"owner_reason" text,
	"handed_off_by_user_id" text,
	"handed_off_at" timestamp,
	"handoff_note" text,
	"can_wait" boolean DEFAULT false NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"candidate_key" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"resolved_by_message_id" uuid,
	"resolved_by_user_id" text,
	"resolution_note" text,
	"resolved_at" timestamp,
	"last_asked_at" timestamp NOT NULL,
	"due_at" timestamp,
	"snoozed_until" timestamp,
	"notified_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_morning_summaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"local_date" text NOT NULL,
	"message_id" uuid NOT NULL,
	"items" jsonb NOT NULL,
	"item_keys" text[] NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "reply_reminder_business_days" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "email_messages" ADD COLUMN "reply_reviewed_at" timestamp;--> statement-breakpoint
ALTER TABLE "email_messages" ADD COLUMN "reply_review_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "morning_summaries_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "morning_summary_time_zone" text DEFAULT 'workspace' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "morning_summary_time" text;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_thread_id_email_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."email_threads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_source_message_id_email_messages_id_fk" FOREIGN KEY ("source_message_id") REFERENCES "public"."email_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_handed_off_by_user_id_user_id_fk" FOREIGN KEY ("handed_off_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_resolved_by_message_id_email_messages_id_fk" FOREIGN KEY ("resolved_by_message_id") REFERENCES "public"."email_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_reply_items" ADD CONSTRAINT "email_reply_items_resolved_by_user_id_user_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_morning_summaries" ADD CONSTRAINT "assistant_morning_summaries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_morning_summaries" ADD CONSTRAINT "assistant_morning_summaries_message_id_assistant_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."assistant_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "email_reply_items_message_key_uq" ON "email_reply_items" USING btree ("source_message_id","candidate_key");--> statement-breakpoint
CREATE INDEX "email_reply_items_owner_idx" ON "email_reply_items" USING btree ("owner_user_id","status","due_at");--> statement-breakpoint
CREATE INDEX "email_reply_items_thread_idx" ON "email_reply_items" USING btree ("thread_id","status");--> statement-breakpoint
CREATE INDEX "email_reply_items_counterparty_idx" ON "email_reply_items" USING btree ("counterparty_email","status");--> statement-breakpoint
CREATE INDEX "email_reply_items_due_idx" ON "email_reply_items" USING btree ("status","notified_at","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_morning_summaries_user_date_uq" ON "assistant_morning_summaries" USING btree ("user_id","local_date");--> statement-breakpoint
CREATE INDEX "assistant_morning_summaries_message_idx" ON "assistant_morning_summaries" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "email_messages_reply_review_idx" ON "email_messages" USING btree ("reply_reviewed_at","sent_at");