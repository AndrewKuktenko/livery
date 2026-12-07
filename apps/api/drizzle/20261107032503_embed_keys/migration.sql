CREATE TABLE "embed_keys" (
	"key_id" text PRIMARY KEY,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"public_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "embed_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "embed_settings" (
	"workspace_id" uuid PRIMARY KEY,
	"allowed_origins" jsonb DEFAULT '[]' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "embed_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "embed_keys_workspace_id_created_at_index" ON "embed_keys" ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "embed_keys" ADD CONSTRAINT "embed_keys_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "embed_settings" ADD CONSTRAINT "embed_settings_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "embed_keys" AS PERMISSIVE FOR ALL TO "livery_app" USING ("embed_keys"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("embed_keys"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "embed_settings" AS PERMISSIVE FOR ALL TO "livery_app" USING ("embed_settings"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("embed_settings"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));