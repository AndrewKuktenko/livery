CREATE TABLE "account_embed_keys" (
	"key_id" text PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"public_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "account_embed_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "account_embed_settings" (
	"account_id" uuid PRIMARY KEY,
	"allowed_origins" jsonb DEFAULT '[]' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_embed_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "editor_sessions" DROP CONSTRAINT "editor_sessions_level_type";--> statement-breakpoint
ALTER TABLE "editor_sessions" DROP COLUMN "level_type";--> statement-breakpoint
ALTER TABLE "editor_sessions" DROP COLUMN "level_external_id";--> statement-breakpoint
CREATE INDEX "account_embed_keys_account_id_created_at_index" ON "account_embed_keys" ("account_id","created_at");--> statement-breakpoint
ALTER TABLE "account_embed_keys" ADD CONSTRAINT "account_embed_keys_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "account_embed_settings" ADD CONSTRAINT "account_embed_settings_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_embed_keys" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_embed_keys"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_embed_keys"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_embed_settings" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_embed_settings"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_embed_settings"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));