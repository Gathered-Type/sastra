CREATE TABLE "connector_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"consent_id" text NOT NULL,
	"request_key" text NOT NULL,
	"revision" uuid NOT NULL,
	"operation" text NOT NULL,
	"input" jsonb NOT NULL,
	"preview" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"result_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"decided_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "connector_grants" (
	"consent_id" text PRIMARY KEY NOT NULL,
	"permissions" text[] NOT NULL,
	"revision" uuid DEFAULT gen_random_uuid() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "connector_actions" ADD CONSTRAINT "connector_actions_consent_id_connector_grants_consent_id_fk" FOREIGN KEY ("consent_id") REFERENCES "public"."connector_grants"("consent_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_grants" ADD CONSTRAINT "connector_grants_consent_id_oauth_consent_id_fk" FOREIGN KEY ("consent_id") REFERENCES "public"."oauth_consent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "connector_actions_key" ON "connector_actions" USING btree ("consent_id","request_key");--> statement-breakpoint
CREATE INDEX "connector_actions_queue" ON "connector_actions" USING btree ("consent_id","status","created_at");