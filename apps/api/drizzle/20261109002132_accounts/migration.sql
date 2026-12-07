CREATE TABLE "account_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_members_account_id_user_id_unique" UNIQUE("account_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "account_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "test_addresses" DROP CONSTRAINT "test_addresses_member_id_members_id_fkey";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "account_id" uuid;--> statement-breakpoint
-- Workspaces made before Accounts (staging only: nothing is live) each get an Account of their
-- own, named after them. Their Owners and Admins become the Account's, and stay Members as
-- Managers so their CLI keys keep working (docs/adr/0048).
INSERT INTO "accounts" ("id", "name", "created_at") SELECT "id", "name", "created_at" FROM "workspaces";--> statement-breakpoint
UPDATE "workspaces" SET "account_id" = "id";--> statement-breakpoint
INSERT INTO "account_members" ("account_id", "user_id", "role") SELECT "workspace_id", "user_id", "role" FROM "members" WHERE "role" IN ('owner', 'admin');--> statement-breakpoint
UPDATE "members" SET "role" = 'manager' WHERE "role" IN ('owner', 'admin');--> statement-breakpoint
UPDATE "invitations" SET "role" = 'manager' WHERE "role" IN ('owner', 'admin');--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "account_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "account_members_user_id_index" ON "account_members" ("user_id");--> statement-breakpoint
CREATE INDEX "workspaces_account_id_index" ON "workspaces" ("account_id");--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "account_members" ADD CONSTRAINT "account_members_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_members" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_members"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_members"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "account_members" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "account_isolation" ON "accounts" AS PERMISSIVE FOR ALL TO "livery_app" USING ("accounts"."id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("accounts"."id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "accounts" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "account_isolation" ON "workspaces" AS PERMISSIVE FOR ALL TO "livery_app" USING ("workspaces"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("workspaces"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));