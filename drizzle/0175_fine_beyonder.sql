ALTER TABLE "print_payments" ADD COLUMN "wire_sent_at" timestamp;--> statement-breakpoint
ALTER TABLE "print_payments" ADD COLUMN "wire_sent_by" text;--> statement-breakpoint
ALTER TABLE "print_payments" ADD CONSTRAINT "print_payments_wire_sent_by_user_id_fk" FOREIGN KEY ("wire_sent_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;