CREATE TABLE "body_designs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"group_id" uuid,
	"tenant_id" uuid,
	"template_key" text NOT NULL,
	"design" text NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by_type" text,
	"locked_by_id" text,
	"locked_by_key_id" uuid,
	CONSTRAINT "body_designs_level_template" UNIQUE NULLS NOT DISTINCT("workspace_id","group_id","tenant_id","template_key"),
	CONSTRAINT "body_designs_one_level" CHECK ("group_id" is null or "tenant_id" is null)
);
--> statement-breakpoint
ALTER TABLE "body_designs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "features" jsonb DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "body_designs" ADD CONSTRAINT "body_designs_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "body_designs" ADD CONSTRAINT "body_designs_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "body_designs" ADD CONSTRAINT "body_designs_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "body_designs" AS PERMISSIVE FOR ALL TO "livery_app" USING ("body_designs"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("body_designs"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));