CREATE TABLE "account_theme_fields" (
	"account_id" uuid,
	"field" text,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_theme_fields_pkey" PRIMARY KEY("account_id","field")
);
--> statement-breakpoint
ALTER TABLE "account_theme_fields" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_theme_fields" ADD CONSTRAINT "account_theme_fields_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_theme_fields" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_theme_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_theme_fields"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));