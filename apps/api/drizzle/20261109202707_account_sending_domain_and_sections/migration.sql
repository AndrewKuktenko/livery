CREATE TABLE "account_sections" (
	"id" text PRIMARY KEY,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "workspace_isolation" ON "sending_domains";--> statement-breakpoint
ALTER TABLE "sending_domains" ADD COLUMN "id" uuid DEFAULT gen_random_uuid();--> statement-breakpoint
-- An Account's own Sending domain (docs/adr/0078): each row names its Account, and the Account's
-- own has no Workspace. The rows so far are Workspaces': their Account comes from the Workspace.
ALTER TABLE "sending_domains" ADD COLUMN "account_id" uuid;--> statement-breakpoint
UPDATE "sending_domains" SET "account_id" = "workspaces"."account_id" FROM "workspaces" WHERE "workspaces"."id" = "sending_domains"."workspace_id";--> statement-breakpoint
ALTER TABLE "sending_domains" ALTER COLUMN "account_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sending_domains" DROP CONSTRAINT "sending_domains_pkey";--> statement-breakpoint
ALTER TABLE "sending_domains" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "sending_domains" ALTER COLUMN "workspace_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sending_domains" ADD CONSTRAINT "sending_domains_workspace_id_unique" UNIQUE("workspace_id");--> statement-breakpoint
CREATE INDEX "account_sections_account" ON "account_sections" ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sending_domains_account_own" ON "sending_domains" ("account_id") WHERE "workspace_id" is null;--> statement-breakpoint
ALTER TABLE "account_sections" ADD CONSTRAINT "account_sections_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sending_domains" ADD CONSTRAINT "sending_domains_account_id_accounts_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "account_isolation" ON "account_sections" AS PERMISSIVE FOR ALL TO "livery_app" USING ("account_sections"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) WITH CHECK ("account_sections"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "workspace_or_account_isolation" ON "sending_domains" AS PERMISSIVE FOR ALL TO "livery_app" USING (("sending_domains"."workspace_id" is null and "sending_domains"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) or "sending_domains"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK (("sending_domains"."workspace_id" is null and "sending_domains"."account_id" = (select nullif(current_setting('app.account_id', true), '')::uuid)) or "sending_domains"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
-- The worker's domain check now checks Accounts' domains too: each waiting row's Workspace (null
-- for an Account's own) and Account. As before it runs as the owner and returns only IDs.
DROP FUNCTION pending_sending_domains();--> statement-breakpoint
CREATE FUNCTION pending_sending_domains() RETURNS TABLE (workspace_id uuid, account_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT workspace_id, account_id FROM sending_domains WHERE status = 'pending' ORDER BY checked_at NULLS FIRST
$$;
