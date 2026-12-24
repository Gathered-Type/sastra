CREATE TABLE "assistant_personal_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"target" jsonb NOT NULL,
	"note" text,
	"remind_at" timestamp with time zone,
	"status" text DEFAULT 'active' NOT NULL,
	"next_check_at" timestamp with time zone NOT NULL,
	"delivered_message_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "teammate_pace" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "weekly_review" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_personal_reminders" ADD CONSTRAINT "assistant_personal_reminders_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_personal_reminders" ADD CONSTRAINT "assistant_personal_reminders_delivered_message_id_assistant_messages_id_fk" FOREIGN KEY ("delivered_message_id") REFERENCES "public"."assistant_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_personal_reminders_owner_idx" ON "assistant_personal_reminders" USING btree ("user_id","id");--> statement-breakpoint
CREATE INDEX "assistant_personal_reminders_due_idx" ON "assistant_personal_reminders" USING btree ("next_check_at","id") WHERE "assistant_personal_reminders"."status" = 'active';