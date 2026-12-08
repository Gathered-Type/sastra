ALTER TABLE "workspace_settings" ALTER COLUMN "org_name" SET DEFAULT 'Workspace';--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "org_aliases" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "internal_email_domains" text[] DEFAULT ARRAY[]::text[] NOT NULL;--> statement-breakpoint
UPDATE "workspace_settings"
SET "org_name" = 'Workspace'
WHERE "id" = 'workspace' AND "org_name" IS NULL;
