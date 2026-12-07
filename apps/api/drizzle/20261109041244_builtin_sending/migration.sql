CREATE TABLE "sending_domains" (
	"workspace_id" uuid PRIMARY KEY,
	"domain" text NOT NULL,
	"from_address" text NOT NULL,
	"status" text NOT NULL,
	"dkim_tokens" jsonb NOT NULL,
	"dkim_status" text NOT NULL,
	"mail_from_status" text NOT NULL,
	"mail_from_mx" text NOT NULL,
	"checked_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sending_domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sending_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"own_domain" boolean DEFAULT false NOT NULL,
	"notification_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sending_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "sending_paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "sending_paused_reason" text;--> statement-breakpoint
CREATE UNIQUE INDEX "sending_domains_domain_in_use" ON "sending_domains" ("domain") WHERE "status" <> 'failed';--> statement-breakpoint
CREATE INDEX "sending_events_account_id_kind_created_at_index" ON "sending_events" ("account_id","kind","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sending_events_notification" ON "sending_events" ("notification_id");--> statement-breakpoint
ALTER TABLE "sending_domains" ADD CONSTRAINT "sending_domains_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sending_events" ADD CONSTRAINT "sending_events_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sending_events" ADD CONSTRAINT "sending_events_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "sending_domains" AS PERMISSIVE FOR ALL TO "livery_app" USING ("sending_domains"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("sending_domains"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "account_isolation" ON "sending_events" AS PERMISSIVE FOR ALL TO "livery_app" USING ("sending_events"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("sending_events"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));