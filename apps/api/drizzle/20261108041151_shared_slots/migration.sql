CREATE TABLE "shared_slot_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"group_id" uuid,
	"tenant_id" uuid,
	"slot" text NOT NULL,
	"locale" text NOT NULL,
	"value" text NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by_type" text,
	"locked_by_id" text,
	"locked_by_key_id" uuid,
	CONSTRAINT "shared_slot_overrides_level_slot_locale" UNIQUE NULLS NOT DISTINCT("workspace_id","group_id","tenant_id","slot","locale"),
	CONSTRAINT "shared_slot_overrides_one_level" CHECK ("group_id" is null or "tenant_id" is null)
);
--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" ADD CONSTRAINT "shared_slot_overrides_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" ADD CONSTRAINT "shared_slot_overrides_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" ADD CONSTRAINT "shared_slot_overrides_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "shared_slot_overrides" AS PERMISSIVE FOR ALL TO "livery_app" USING ("shared_slot_overrides"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("shared_slot_overrides"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));