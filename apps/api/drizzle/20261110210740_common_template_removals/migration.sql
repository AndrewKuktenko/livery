CREATE TABLE "common_template_removals" (
	"common_template_id" uuid,
	"workspace_id" uuid,
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"member_id" uuid NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "common_template_removals_pkey" PRIMARY KEY("common_template_id","workspace_id")
);
--> statement-breakpoint
ALTER TABLE "common_template_removals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "common_template_removals" ADD CONSTRAINT "common_template_removals_rI36I9K3qdST_fkey" FOREIGN KEY ("common_template_id") REFERENCES "common_templates"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_template_removals" ADD CONSTRAINT "common_template_removals_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_template_removals" ADD CONSTRAINT "common_template_removals_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "common_template_removals" AS PERMISSIVE FOR ALL TO "livery_app" USING ("common_template_removals"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("common_template_removals"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));