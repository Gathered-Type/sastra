ALTER TABLE "projects" RENAME COLUMN "translated_title" TO "target_language_title";--> statement-breakpoint
ALTER TABLE "workspace_settings" ALTER COLUMN "org_name" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "workspace_settings" ALTER COLUMN "org_aliases" SET DEFAULT ARRAY[]::text[];--> statement-breakpoint
ALTER TABLE "workspace_settings" ALTER COLUMN "internal_email_domains" SET DEFAULT ARRAY[]::text[];--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "legal_name" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "source_language" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "target_language" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "default_territory" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "default_currency" text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "mission_context" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "contact_email" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "contact_phone" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_line_1" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_line_2" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_city" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_region" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_postal_code" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "address_country" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "registration_number" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "tax_id" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "payment_instructions" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "work_days" integer[] DEFAULT ARRAY[1,2,3,4,5]::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "work_hours_start" integer DEFAULT 540 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "work_hours_end" integer DEFAULT 1020 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "weekly_digest_day" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "weekly_digest_time" text DEFAULT '09:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "words_per_page" integer DEFAULT 250 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "language_expansion_factor" numeric(5, 2) DEFAULT '1.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "trim_width_in" numeric(6, 2) DEFAULT '6.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "trim_height_in" numeric(6, 2) DEFAULT '9.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "default_delivery_location" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "financial_email" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "default_cc_emails" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "funding_account_label" text;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_translation" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_proofreading" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_editing" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_cover_design" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_typesetting" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_project_management" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_print_ship" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_audiobook" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_video_series" numeric(10, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "setup_completed_at" timestamp;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "source_language" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "target_language" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "issuer_snapshot" jsonb;
--> statement-breakpoint
UPDATE "invoices" i
SET "issuer_snapshot" = jsonb_build_object(
  'orgName', w."org_name",
  'legalName', w."legal_name",
  'logoFileId', w."logo_file_id",
  'accentColor', w."accent_color",
  'contactEmail', w."contact_email",
  'contactPhone', w."contact_phone",
  'address', ARRAY_REMOVE(ARRAY[
    w."address_line_1", w."address_line_2", w."address_city",
    w."address_region", w."address_postal_code", w."address_country"
  ], NULL),
  'registrationNumber', w."registration_number",
  'taxId', w."tax_id",
  'paymentInstructions', w."payment_instructions"
)
FROM "workspace_settings" w
WHERE w."id" = 'workspace' AND i."issuer_snapshot" IS NULL;
