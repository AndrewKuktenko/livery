CREATE TABLE "getting_started_dismissals" (
	"workspace_id" uuid,
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "getting_started_dismissals_pkey" PRIMARY KEY("workspace_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "getting_started_dismissals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "getting_started_dismissals" ADD CONSTRAINT "getting_started_dismissals_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "getting_started_dismissals" ADD CONSTRAINT "getting_started_dismissals_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "getting_started_dismissals" AS PERMISSIVE FOR ALL TO "livery_app" USING ("getting_started_dismissals"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("getting_started_dismissals"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));