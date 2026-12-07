CREATE TABLE "account_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"example" text DEFAULT '' NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_fields_account_id_key_unique" UNIQUE("account_id","key")
);
--> statement-breakpoint
ALTER TABLE "account_fields" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_fields" ADD CONSTRAINT "account_fields_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_fields" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));