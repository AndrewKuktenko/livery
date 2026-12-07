-- Only the Workspace's own overrides stay: a Group's or a Tenant's would collide with them under the new unique keys.
DELETE FROM "theme_overrides" WHERE "group_id" IS NOT NULL OR "tenant_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "slot_overrides" WHERE "group_id" IS NOT NULL OR "tenant_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "shared_slot_overrides" WHERE "group_id" IS NOT NULL OR "tenant_id" IS NOT NULL;--> statement-breakpoint
DELETE FROM "body_designs" WHERE "group_id" IS NOT NULL OR "tenant_id" IS NOT NULL;--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "groups";--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "tenants";--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "tenant_editing_off";--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "tenant_publish_failures";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP CONSTRAINT "slot_overrides_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP CONSTRAINT "slot_overrides_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP CONSTRAINT "theme_overrides_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP CONSTRAINT "theme_overrides_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "tenant_editing_off" DROP CONSTRAINT "tenant_editing_off_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "body_designs" DROP CONSTRAINT "body_designs_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "body_designs" DROP CONSTRAINT "body_designs_tenant_id_tenants_id_fkey";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP CONSTRAINT "shared_slot_overrides_group_id_groups_id_fkey";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP CONSTRAINT "shared_slot_overrides_tenant_id_tenants_id_fkey";--> statement-breakpoint
DROP TABLE "groups";--> statement-breakpoint
DROP TABLE "tenants";--> statement-breakpoint
DROP TABLE "tenant_editing_off";--> statement-breakpoint
DROP TABLE "tenant_publish_failures";--> statement-breakpoint
ALTER TABLE "body_designs" DROP CONSTRAINT "body_designs_level_template";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP CONSTRAINT "shared_slot_overrides_level_slot_locale";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP CONSTRAINT "slot_overrides_level_slot_locale";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP CONSTRAINT "theme_overrides_level_field";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP CONSTRAINT "slot_overrides_one_level";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP CONSTRAINT "theme_overrides_one_level";--> statement-breakpoint
ALTER TABLE "body_designs" DROP CONSTRAINT "body_designs_one_level";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP CONSTRAINT "shared_slot_overrides_one_level";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "group_id";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "locked_at";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "locked_by_type";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "locked_by_id";--> statement-breakpoint
ALTER TABLE "slot_overrides" DROP COLUMN "locked_by_key_id";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "group_id";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "locked_at";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "locked_by_type";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "locked_by_id";--> statement-breakpoint
ALTER TABLE "theme_overrides" DROP COLUMN "locked_by_key_id";--> statement-breakpoint
ALTER TABLE "alert_events" DROP COLUMN "tenant";--> statement-breakpoint
ALTER TABLE "audit_events" DROP COLUMN "level";--> statement-breakpoint
ALTER TABLE "versions" DROP COLUMN "scope";--> statement-breakpoint
ALTER TABLE "publish_requests" DROP COLUMN "scope";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "group_id";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "locked_at";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "locked_by_type";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "locked_by_id";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "locked_by_key_id";--> statement-breakpoint
ALTER TABLE "body_designs" DROP COLUMN "set_aside";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "group_id";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "tenant_id";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "locked_at";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "locked_by_type";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "locked_by_id";--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" DROP COLUMN "locked_by_key_id";--> statement-breakpoint
ALTER TABLE "workspace_settings" DROP COLUMN "level_nouns";--> statement-breakpoint
ALTER TABLE "body_designs" ADD CONSTRAINT "body_designs_template" UNIQUE("workspace_id","template_key");--> statement-breakpoint
ALTER TABLE "shared_slot_overrides" ADD CONSTRAINT "shared_slot_overrides_slot_locale" UNIQUE("workspace_id","slot","locale");--> statement-breakpoint
ALTER TABLE "slot_overrides" ADD CONSTRAINT "slot_overrides_slot_locale" UNIQUE("workspace_id","template_key","slot","locale");--> statement-breakpoint
ALTER TABLE "theme_overrides" ADD CONSTRAINT "theme_overrides_field" UNIQUE("workspace_id","field");