CREATE TABLE "chat_follow_through_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"due_date" date,
	"status" text DEFAULT 'open' NOT NULL,
	"task_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"closed_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "chat_follow_through_reads" (
	"channel_id" uuid PRIMARY KEY NOT NULL,
	"through_message_id" uuid NOT NULL,
	"read_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage_settings" ADD COLUMN "assistant_chat_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "chat_follow_through_items" ADD CONSTRAINT "chat_follow_through_items_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_follow_through_items" ADD CONSTRAINT "chat_follow_through_items_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_follow_through_items" ADD CONSTRAINT "chat_follow_through_items_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_follow_through_items" ADD CONSTRAINT "chat_follow_through_items_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_follow_through_reads" ADD CONSTRAINT "chat_follow_through_reads_channel_id_chat_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."chat_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_follow_through_owner_idx" ON "chat_follow_through_items" USING btree ("owner_user_id","status");--> statement-breakpoint
CREATE INDEX "chat_follow_through_channel_idx" ON "chat_follow_through_items" USING btree ("channel_id","status");--> statement-breakpoint
-- Move project update summaries to the new shipped default. Settings ▸ AI always
-- records updated_by on save, so a model an admin chose is left alone.
UPDATE "ai_task_models"
SET "model" = 'openai/gpt-6-luna', "updated_at" = now()
WHERE "updated_by" IS NULL
  AND "task_key" = 'project_update_review'
  AND "model" = 'openai/gpt-5.4-mini';
