CREATE TABLE "assistant_reads" (
	"user_id" text PRIMARY KEY NOT NULL,
	"last_read_message_id" uuid,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_reads" ADD CONSTRAINT "assistant_reads_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Count only messages that arrive after this release. Each existing
-- conversation starts read through its newest message, so nobody opens the app
-- to a badge for months of earlier replies.
INSERT INTO "assistant_reads" ("user_id", "last_read_message_id")
SELECT DISTINCT ON ("user_id") "user_id", "id"
FROM "assistant_messages"
ORDER BY "user_id", "id" DESC;
