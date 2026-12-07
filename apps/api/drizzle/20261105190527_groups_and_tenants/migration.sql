CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "groups_workspace_id_external_id_unique" UNIQUE("workspace_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"group_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_workspace_id_external_id_unique" UNIQUE("workspace_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "id" uuid DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "id" uuid DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "group_id" uuid;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD COLUMN "tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP CONSTRAINT "slot_overrides_pkey";--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP CONSTRAINT "theme_overrides_pkey";--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD CONSTRAINT "slot_overrides_level_slot_locale" UNIQUE NULLS NOT DISTINCT("workspace_id","group_id","tenant_id","template_key","slot","locale");--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD CONSTRAINT "theme_overrides_level_field" UNIQUE NULLS NOT DISTINCT("workspace_id","group_id","tenant_id","field");--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD CONSTRAINT "slot_overrides_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD CONSTRAINT "slot_overrides_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD CONSTRAINT "theme_overrides_group_id_groups_id_fkey" FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD CONSTRAINT "theme_overrides_tenant_id_tenants_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD CONSTRAINT "slot_overrides_one_level" CHECK ("group_id" is null or "tenant_id" is null);--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD CONSTRAINT "theme_overrides_one_level" CHECK ("group_id" is null or "tenant_id" is null);--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "groups" AS PERMISSIVE FOR ALL TO "livery_app" USING ("groups"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("groups"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "tenants" AS PERMISSIVE FOR ALL TO "livery_app" USING ("tenants"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("tenants"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));