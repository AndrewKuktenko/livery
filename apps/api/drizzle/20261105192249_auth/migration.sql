-- Better Auth replaces the interim API keys (docs/adr/0010). Their lookup function goes, and
-- the interim keys stop working: they have no type or member.
DROP FUNCTION "livery_workspace_for_api_key"(text);--> statement-breakpoint
DELETE FROM "api_keys";--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"member_id" uuid,
	"key_id" uuid,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"provider_id" text NOT NULL,
	"provider_user_id" text NOT NULL,
	"password" text,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"inviter_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "members_workspace_id_user_id_unique" UNIQUE("workspace_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"token" text NOT NULL UNIQUE,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"active_workspace_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"name" text NOT NULL,
	"email" text NOT NULL UNIQUE,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "verifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "api_keys" DROP CONSTRAINT "api_keys_key_hash_key";--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "config_id" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "start" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "prefix" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "permissions" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "metadata" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "last_request" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "remaining" integer;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "refill_interval" integer;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "refill_amount" integer;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "last_refill_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "rate_limit_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "rate_limit_time_window" integer;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "rate_limit_max" integer;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "request_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "author_key_id" uuid;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "slug" text;--> statement-breakpoint
UPDATE "workspaces" SET "slug" = "id"::text;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "metadata" text;--> statement-breakpoint
ALTER TABLE "api_keys" DROP COLUMN "key_hash";--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "id" SET DEFAULT gen_random_uuid();--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_key_key" UNIQUE("key");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_slug_key" UNIQUE("slug");--> statement-breakpoint
CREATE INDEX "api_keys_workspace_id_index" ON "api_keys" ("workspace_id");--> statement-breakpoint
CREATE INDEX "audit_events_workspace_id_created_at_index" ON "audit_events" ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "credentials_user_id_index" ON "credentials" ("user_id");--> statement-breakpoint
CREATE INDEX "invitations_workspace_id_index" ON "invitations" ("workspace_id");--> statement-breakpoint
CREATE INDEX "invitations_email_index" ON "invitations" ("email");--> statement-breakpoint
CREATE INDEX "members_user_id_index" ON "members" ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_id_index" ON "sessions" ("user_id");--> statement-breakpoint
CREATE INDEX "verifications_identifier_index" ON "verifications" ("identifier");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_inviter_id_users_id_fkey" FOREIGN KEY ("inviter_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "auth_scope" ON "api_keys" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "audit_events" AS PERMISSIVE FOR ALL TO "livery_app" USING ("audit_events"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("audit_events"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "credentials" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "invitations" AS PERMISSIVE FOR ALL TO "livery_app" USING ("invitations"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("invitations"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "invitations" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "members" AS PERMISSIVE FOR ALL TO "livery_app" USING ("members"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("members"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "members" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "sessions" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "users" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "verifications" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "workspaces" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');