CREATE TABLE "publish_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"status" text NOT NULL,
	"member_id" uuid NOT NULL,
	"key_id" uuid,
	"note" text,
	"source" jsonb NOT NULL,
	"diff" jsonb NOT NULL,
	"checks" jsonb NOT NULL,
	"critical_templates" jsonb NOT NULL,
	"version" integer,
	"decided_by_member_id" uuid,
	"decided_at" timestamp with time zone,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "publish_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspace_settings" (
	"workspace_id" uuid PRIMARY KEY,
	"agents_may_publish" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "critical" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "publish_requests_workspace_id_created_at_index" ON "publish_requests" ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "publish_requests" ADD CONSTRAINT "publish_requests_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD CONSTRAINT "workspace_settings_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "publish_requests" AS PERMISSIVE FOR ALL TO "livery_app" USING ("publish_requests"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("publish_requests"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "workspace_settings" AS PERMISSIVE FOR ALL TO "livery_app" USING ("workspace_settings"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("workspace_settings"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));