CREATE TABLE "starters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "starters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "source" text DEFAULT 'code' NOT NULL;--> statement-breakpoint
CREATE INDEX "starters_workspace_id_index" ON "starters" ("workspace_id");--> statement-breakpoint
ALTER TABLE "starters" ADD CONSTRAINT "starters_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "starters" AS PERMISSIVE FOR ALL TO "livery_app" USING ("starters"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("starters"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));