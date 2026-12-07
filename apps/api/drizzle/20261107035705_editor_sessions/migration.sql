CREATE TABLE "editor_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"secret_hash" text NOT NULL UNIQUE,
	"embed_key_id" text NOT NULL,
	"jti" text NOT NULL,
	"editor_id" text NOT NULL,
	"editor_name" text NOT NULL,
	"editor_email" text NOT NULL,
	"level_type" text NOT NULL,
	"level_external_id" text NOT NULL,
	"permissions" jsonb NOT NULL,
	"locales" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "editor_sessions_workspace_id_jti_unique" UNIQUE("workspace_id","jti"),
	CONSTRAINT "editor_sessions_level_type" CHECK ("level_type" in ('tenant', 'group'))
);
--> statement-breakpoint
ALTER TABLE "editor_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "editor_sessions_workspace_id_expires_at_index" ON "editor_sessions" ("workspace_id","expires_at");--> statement-breakpoint
ALTER TABLE "editor_sessions" ADD CONSTRAINT "editor_sessions_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "editor_sessions" AS PERMISSIVE FOR ALL TO "livery_app" USING ("editor_sessions"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("editor_sessions"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));