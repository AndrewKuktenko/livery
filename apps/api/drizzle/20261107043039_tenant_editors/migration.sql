CREATE TABLE "tenant_editing_off" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"group_id" uuid,
	"theme_field" text,
	"template_key" text,
	"slot" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_editing_off_target" UNIQUE NULLS NOT DISTINCT("workspace_id","group_id","theme_field","template_key","slot"),
	CONSTRAINT "tenant_editing_off_one_target" CHECK (("theme_field" is not null and "template_key" is null and "slot" is null) or ("theme_field" is null and "template_key" is not null and "slot" is not null))
);
--> statement-breakpoint
ALTER TABLE "tenant_editing_off" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor" jsonb;--> statement-breakpoint
ALTER TABLE "test_mail_log" ADD COLUMN "editor_id" text;--> statement-breakpoint
ALTER TABLE "test_mail_log" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_editing_off" ADD CONSTRAINT "tenant_editing_off_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tenant_editing_off" ADD CONSTRAINT "tenant_editing_off_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "test_mail_log" ADD CONSTRAINT "test_mail_log_one_sender" CHECK (("member_id" is null) <> ("editor_id" is null));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "tenant_editing_off" AS PERMISSIVE FOR ALL TO "livery_app" USING ("tenant_editing_off"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("tenant_editing_off"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));