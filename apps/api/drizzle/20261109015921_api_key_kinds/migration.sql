ALTER TABLE "api_keys" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "mode" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "scope_id" uuid;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "account_id" uuid;--> statement-breakpoint
-- Keys made before v3 (staging only: nothing is live) are Workspace live keys: an SDK key is a
-- send key and a CLI key a developer key, and their lv_sdk_/lv_cli_ text keeps working
-- (docs/adr/0055).
UPDATE "api_keys" SET "kind" = CASE "config_id" WHEN 'sdk' THEN 'send' ELSE 'developer' END, "mode" = 'live', "scope" = 'workspace', "scope_id" = "workspace_id", "account_id" = (SELECT "account_id" FROM "workspaces" WHERE "workspaces"."id" = "api_keys"."workspace_id");--> statement-breakpoint
UPDATE "api_keys" SET "config_id" = "kind";--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "mode" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scope" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "scope_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "account_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ALTER COLUMN "workspace_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "api_keys_account_id_index" ON "api_keys" ("account_id");--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_scope" CHECK (("scope" = 'workspace' and "workspace_id" = "scope_id") or ("scope" = 'account' and "workspace_id" is null and "account_id" = "scope_id"));
