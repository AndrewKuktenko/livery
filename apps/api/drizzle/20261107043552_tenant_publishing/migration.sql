CREATE TABLE "tenant_publish_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"level" jsonb NOT NULL,
	"editor" jsonb NOT NULL,
	"requested" boolean NOT NULL,
	"code" text NOT NULL,
	"checks" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenant_publish_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "embed_settings" ADD COLUMN "tenant_publishing" text DEFAULT 'approval' NOT NULL;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "tenant_publishing" text;--> statement-breakpoint
ALTER TABLE "publish_requests" ADD COLUMN "request_source" text DEFAULT 'agent' NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_requests" ADD COLUMN "scope" jsonb;--> statement-breakpoint
ALTER TABLE "publish_requests" ADD COLUMN "requested_by_editor" jsonb;--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "tenant_publishing" text;--> statement-breakpoint
ALTER TABLE "publish_requests" ALTER COLUMN "member_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "tenant_publish_failures_workspace_id_created_at_index" ON "tenant_publish_failures" ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "tenant_publish_failures" ADD CONSTRAINT "tenant_publish_failures_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "tenant_publish_failures" AS PERMISSIVE FOR ALL TO "livery_app" USING ("tenant_publish_failures"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("tenant_publish_failures"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));