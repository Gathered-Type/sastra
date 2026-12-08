ALTER TABLE "budget_items" ADD COLUMN "shipping_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "print_quotes" ADD COLUMN "shipping_estimate" jsonb;