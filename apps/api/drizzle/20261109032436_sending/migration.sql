CREATE TABLE "provider_connections" (
	"id" uuid PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"workspace_id" uuid UNIQUE,
	"provider" text NOT NULL,
	"settings" jsonb NOT NULL,
	"secrets" text NOT NULL,
	"secret_ending" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "provider_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sent_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"template_key" text NOT NULL,
	"version" integer,
	"recipient" text,
	"subject" text,
	"html" text,
	"status" text NOT NULL,
	"test" boolean NOT NULL,
	"method" text,
	"provider" text,
	"message_id" text,
	"error_code" text,
	"error_message" text,
	"key_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "sent_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "sending_method" text DEFAULT 'builtin' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "sending_method" text;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_connections_account_own" ON "provider_connections" ("account_id") WHERE "workspace_id" is null;--> statement-breakpoint
CREATE INDEX "sent_emails_workspace_id_test_created_at_index" ON "sent_emails" ("workspace_id","test","created_at");--> statement-breakpoint
CREATE INDEX "sent_emails_created_at_index" ON "sent_emails" ("created_at");--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD CONSTRAINT "sent_emails_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_or_account_isolation" ON "provider_connections" AS PERMISSIVE FOR ALL TO "livery_app" USING (("provider_connections"."workspace_id" is null and "provider_connections"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) or "provider_connections"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK (("provider_connections"."workspace_id" is null and "provider_connections"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) or "provider_connections"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "sent_emails" AS PERMISSIVE FOR ALL TO "livery_app" USING ("sent_emails"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("sent_emails"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));