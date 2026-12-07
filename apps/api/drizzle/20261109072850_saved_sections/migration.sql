CREATE TABLE "saved_sections" (
	"id" text PRIMARY KEY,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "saved_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "saved_sections_workspace" ON "saved_sections" ("workspace_id");--> statement-breakpoint
ALTER TABLE "saved_sections" ADD CONSTRAINT "saved_sections_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "saved_sections" AS PERMISSIVE FOR ALL TO "livery_app" USING ("saved_sections"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("saved_sections"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));