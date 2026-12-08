ALTER TYPE "public"."budget_category" ADD VALUE 'shipping_handling' BEFORE 'audiobook';--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "rate_shipping_per_cbm" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "shipping_handling_fee" numeric(10, 2) DEFAULT '0' NOT NULL;