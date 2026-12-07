CREATE TABLE "account_detail_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_detail_fields_account_id_key_unique" UNIQUE("account_id","key")
);
--> statement-breakpoint
ALTER TABLE "account_detail_fields" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "workspace_details" (
	"workspace_id" uuid,
	"field" text,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_details_pkey" PRIMARY KEY("workspace_id","field")
);
--> statement-breakpoint
ALTER TABLE "workspace_details" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_detail_fields" ADD CONSTRAINT "account_detail_fields_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspace_details" ADD CONSTRAINT "workspace_details_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_detail_fields" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_detail_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_detail_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "workspace_details" AS PERMISSIVE FOR ALL TO "livery_app" USING ("workspace_details"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("workspace_details"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));