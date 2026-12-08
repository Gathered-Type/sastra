ALTER TABLE "budget_approval_requests" ADD COLUMN "overridden_by_id" text;--> statement-breakpoint
ALTER TABLE "budget_approval_requests" ADD COLUMN "overridden_at" timestamp;--> statement-breakpoint
ALTER TABLE "budget_approval_requests" ADD COLUMN "override_reason" text;--> statement-breakpoint
ALTER TABLE "budget_approval_requests" ADD CONSTRAINT "budget_approval_requests_overridden_by_id_user_id_fk" FOREIGN KEY ("overridden_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;