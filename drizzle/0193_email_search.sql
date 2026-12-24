CREATE TABLE "email_search" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"authored_text" text NOT NULL,
	"history_text" text NOT NULL,
	"history_kind" text,
	"content_hash" text NOT NULL,
	"embedding" vector(1024),
	"embedding_model" text,
	"embedding_status" text NOT NULL,
	"embedding_attempts" integer DEFAULT 0 NOT NULL,
	"next_embedding_attempt_at" timestamp,
	CONSTRAINT "email_search_text_bounds" CHECK (
      length("email_search"."subject") <= 1000 and length("email_search"."authored_text") <= 12000
      and length("email_search"."history_text") <= 12000
    )
);
--> statement-breakpoint
ALTER TABLE "email_messages" ADD COLUMN "search_index_dirty" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "email_search" ADD CONSTRAINT "email_search_message_id_email_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."email_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_search_authored_fts_idx" ON "email_search" USING gin (to_tsvector('simple', "subject" || ' ' || "authored_text"));--> statement-breakpoint
CREATE INDEX "email_search_embedding_queue_idx" ON "email_search" USING btree ("next_embedding_attempt_at","message_id") WHERE "email_search"."embedding_status" in ('pending', 'failed');--> statement-breakpoint
CREATE INDEX "email_messages_search_backfill_idx" ON "email_messages" USING btree (coalesce("sent_at", "created_at") desc,"id") WHERE "email_messages"."search_index_dirty";
--> statement-breakpoint
CREATE FUNCTION mark_email_search_dirty() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.search_index_dirty := true;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER email_messages_mark_search_dirty
BEFORE UPDATE OF subject, body_text, body_html, forwarder_note ON email_messages
FOR EACH ROW
WHEN (
  OLD.subject IS DISTINCT FROM NEW.subject OR
  OLD.body_text IS DISTINCT FROM NEW.body_text OR
  OLD.body_html IS DISTINCT FROM NEW.body_html OR
  OLD.forwarder_note IS DISTINCT FROM NEW.forwarder_note
)
EXECUTE FUNCTION mark_email_search_dirty();
