CREATE TABLE "account_starters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_starters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "common_template_deliveries" (
	"common_template_id" uuid,
	"workspace_id" uuid,
	"account_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "common_template_deliveries_pkey" PRIMARY KEY("common_template_id","workspace_id")
);
--> statement-breakpoint
ALTER TABLE "common_template_deliveries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "common_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"draft" jsonb NOT NULL,
	"published" jsonb,
	"revision" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"all_workspaces" boolean DEFAULT true NOT NULL,
	"workspace_ids" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "common_templates_account_id_key_unique" UNIQUE("account_id","key")
);
--> statement-breakpoint
ALTER TABLE "common_templates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "common_template_id" uuid;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "common_mode" text;--> statement-breakpoint
ALTER TABLE "templates" ADD COLUMN "common_based_on" integer;--> statement-breakpoint
CREATE INDEX "account_starters_account_id_index" ON "account_starters" ("account_id");--> statement-breakpoint
ALTER TABLE "account_starters" ADD CONSTRAINT "account_starters_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_template_deliveries" ADD CONSTRAINT "common_template_deliveries_DLZjyrUA0bDM_fkey" FOREIGN KEY ("common_template_id") REFERENCES "common_templates"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_template_deliveries" ADD CONSTRAINT "common_template_deliveries_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_template_deliveries" ADD CONSTRAINT "common_template_deliveries_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "common_templates" ADD CONSTRAINT "common_templates_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_common_template_id_common_templates_id_fkey" FOREIGN KEY ("common_template_id") REFERENCES "common_templates"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_starters" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_starters"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_starters"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "account_isolation" ON "common_template_deliveries" AS PERMISSIVE FOR ALL TO "livery_app" USING ("common_template_deliveries"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("common_template_deliveries"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "account_isolation" ON "common_templates" AS PERMISSIVE FOR ALL TO "livery_app" USING ("common_templates"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("common_templates"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));