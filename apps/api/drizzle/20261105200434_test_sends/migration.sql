CREATE TABLE "test_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_hash" text,
	"token_expires_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "test_addresses_workspace_id_member_id_email_unique" UNIQUE("workspace_id","member_id","email")
);
--> statement-breakpoint
ALTER TABLE "test_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "test_mail_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"key_id" uuid,
	"kind" text NOT NULL,
	"recipient" text NOT NULL,
	"template_key" text,
	"message_id" text,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "test_mail_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "test_mail_log_workspace_id_kind_sent_at_index" ON "test_mail_log" ("workspace_id","kind","sent_at");--> statement-breakpoint
CREATE INDEX "test_mail_log_member_id_kind_sent_at_index" ON "test_mail_log" ("member_id","kind","sent_at");--> statement-breakpoint
ALTER TABLE "test_addresses" ADD CONSTRAINT "test_addresses_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "test_addresses" ADD CONSTRAINT "test_addresses_member_id_members_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "test_mail_log" ADD CONSTRAINT "test_mail_log_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "test_addresses" AS PERMISSIVE FOR ALL TO "livery_app" USING ("test_addresses"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("test_addresses"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "test_mail_log" AS PERMISSIVE FOR ALL TO "livery_app" USING ("test_mail_log"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("test_mail_log"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));