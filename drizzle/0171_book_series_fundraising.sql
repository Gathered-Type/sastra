CREATE TABLE "book_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "book_series_status_check" CHECK ("book_series"."status" in ('open', 'closed', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "book_series_books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"scope" text DEFAULT '' NOT NULL,
	"cost_lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"estimated_cost" numeric(14, 2),
	"other_funding" numeric(14, 2) DEFAULT '0' NOT NULL,
	"coverage_note" text,
	"goal" numeric(14, 2),
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "book_series_books_goal_check" CHECK ("book_series_books"."goal" >= 0 and "book_series_books"."other_funding" >= 0),
	CONSTRAINT "book_series_books_status_check" CHECK ("book_series_books"."status" in ('active', 'funded', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "book_series_campaigns" (
	"key" text PRIMARY KEY NOT NULL,
	"series_id" uuid NOT NULL,
	"label" text NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_series_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"book_id" uuid,
	"event" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_series_gifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"series_id" uuid NOT NULL,
	"donation_id" uuid NOT NULL,
	"gross" numeric(14, 2) NOT NULL,
	"net" numeric(14, 2) NOT NULL,
	"refund_of_id" uuid,
	"donation_date" date NOT NULL,
	"voided_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "book_series_gifts_amount_check" CHECK ((
    ("book_series_gifts"."refund_of_id" is null and "book_series_gifts"."gross" > 0 and "book_series_gifts"."net" between 0 and "book_series_gifts"."gross") or
    ("book_series_gifts"."refund_of_id" is not null and "book_series_gifts"."gross" < 0 and "book_series_gifts"."net" between "book_series_gifts"."gross" and 0)
  ))
);
--> statement-breakpoint
CREATE TABLE "book_series_transfer_sources" (
	"transfer_id" uuid NOT NULL,
	"gift_id" uuid NOT NULL,
	"net" numeric(14, 2) NOT NULL,
	CONSTRAINT "book_series_transfer_sources_transfer_id_gift_id_pk" PRIMARY KEY("transfer_id","gift_id"),
	CONSTRAINT "book_series_transfer_sources_amount_check" CHECK ("book_series_transfer_sources"."net" <> 0)
);
--> statement-breakpoint
CREATE TABLE "book_series_transfers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" uuid NOT NULL,
	"net" numeric(14, 2) NOT NULL,
	"scope" text NOT NULL,
	"reason" text,
	"refund_id" uuid,
	"booked_on" date NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "book_series_transfers_amount_check" CHECK ("book_series_transfers"."net" <> 0)
);
--> statement-breakpoint
ALTER TABLE "book_series_books" ADD CONSTRAINT "book_series_books_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_books" ADD CONSTRAINT "book_series_books_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_campaigns" ADD CONSTRAINT "book_series_campaigns_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_campaigns" ADD CONSTRAINT "book_series_campaigns_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_changes" ADD CONSTRAINT "book_series_changes_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_changes" ADD CONSTRAINT "book_series_changes_book_id_book_series_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."book_series_books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_changes" ADD CONSTRAINT "book_series_changes_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_gifts" ADD CONSTRAINT "book_series_gifts_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_gifts" ADD CONSTRAINT "book_series_gifts_donation_id_donations_id_fk" FOREIGN KEY ("donation_id") REFERENCES "public"."donations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_gifts" ADD CONSTRAINT "book_series_gifts_refund_of_id_book_series_gifts_id_fk" FOREIGN KEY ("refund_of_id") REFERENCES "public"."book_series_gifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_transfer_sources" ADD CONSTRAINT "book_series_transfer_sources_transfer_id_book_series_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."book_series_transfers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_transfer_sources" ADD CONSTRAINT "book_series_transfer_sources_gift_id_book_series_gifts_id_fk" FOREIGN KEY ("gift_id") REFERENCES "public"."book_series_gifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_transfers" ADD CONSTRAINT "book_series_transfers_book_id_book_series_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."book_series_books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_transfers" ADD CONSTRAINT "book_series_transfers_refund_id_book_series_gifts_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."book_series_gifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_transfers" ADD CONSTRAINT "book_series_transfers_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_series_books_series_idx" ON "book_series_books" USING btree ("series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_series_books_active_project_uq" ON "book_series_books" USING btree ("project_id") WHERE "book_series_books"."status" = 'active';--> statement-breakpoint
CREATE INDEX "book_series_campaigns_series_idx" ON "book_series_campaigns" USING btree ("series_id");--> statement-breakpoint
CREATE INDEX "book_series_changes_series_idx" ON "book_series_changes" USING btree ("series_id","created_at");--> statement-breakpoint
CREATE INDEX "book_series_gifts_series_idx" ON "book_series_gifts" USING btree ("series_id");--> statement-breakpoint
CREATE INDEX "book_series_gifts_donation_idx" ON "book_series_gifts" USING btree ("donation_id");--> statement-breakpoint
CREATE INDEX "book_series_gifts_refund_idx" ON "book_series_gifts" USING btree ("refund_of_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_series_gifts_live_destination_uq" ON "book_series_gifts" USING btree ("donation_id","series_id") WHERE "book_series_gifts"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "book_series_transfer_sources_gift_idx" ON "book_series_transfer_sources" USING btree ("gift_id");--> statement-breakpoint
CREATE INDEX "book_series_transfers_book_idx" ON "book_series_transfers" USING btree ("book_id");