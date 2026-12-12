ALTER TABLE "proposal_submissions" ADD COLUMN "suggested_print_choice" jsonb;--> statement-breakpoint
ALTER TABLE "proposal_submissions" ADD COLUMN "suggested_choice_evidence" text;--> statement-breakpoint
ALTER TABLE "proposal_submissions" ADD COLUMN "suggested_choice_message_id" uuid;--> statement-breakpoint
ALTER TABLE "proposal_submissions" ADD COLUMN "choice_checked_at" timestamp;--> statement-breakpoint
ALTER TABLE "proposal_submissions" ADD CONSTRAINT "proposal_submissions_suggested_choice_message_id_email_messages_id_fk" FOREIGN KEY ("suggested_choice_message_id") REFERENCES "public"."email_messages"("id") ON DELETE set null ON UPDATE no action;