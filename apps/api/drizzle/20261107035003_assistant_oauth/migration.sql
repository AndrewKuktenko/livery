CREATE TABLE "assistant_access_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"token" text NOT NULL UNIQUE,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid,
	"workspace_id" uuid,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_assertions" (
	"id" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_assertions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"client_id" text NOT NULL,
	"user_id" uuid,
	"workspace_id" uuid,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"token" text NOT NULL UNIQUE,
	"client_id" text NOT NULL,
	"session_id" uuid,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_refresh_tokens" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistant_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"client_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "assistant_resources_client_id_resource_id_unique" UNIQUE("client_id","resource_id")
);
--> statement-breakpoint
ALTER TABLE "assistant_resources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "assistants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"client_id" text NOT NULL UNIQUE,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean DEFAULT false,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[] DEFAULT '{}'::text[],
	"user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean DEFAULT false,
	"reference_id" text,
	"metadata" jsonb
);
--> statement-breakpoint
ALTER TABLE "assistants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "oauth_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"identifier" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean DEFAULT false,
	"disabled" boolean DEFAULT false,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	"policy_version" integer DEFAULT 1,
	"metadata" jsonb
);
--> statement-breakpoint
ALTER TABLE "oauth_resources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "assistant_access_tokens_client_id_index" ON "assistant_access_tokens" ("client_id");--> statement-breakpoint
CREATE INDEX "assistant_access_tokens_session_id_index" ON "assistant_access_tokens" ("session_id");--> statement-breakpoint
CREATE INDEX "assistant_access_tokens_user_id_index" ON "assistant_access_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "assistant_access_tokens_authorization_code_id_index" ON "assistant_access_tokens" ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "assistant_access_tokens_refresh_id_index" ON "assistant_access_tokens" ("refresh_id");--> statement-breakpoint
CREATE INDEX "assistant_grants_client_id_index" ON "assistant_grants" ("client_id");--> statement-breakpoint
CREATE INDEX "assistant_grants_user_id_index" ON "assistant_grants" ("user_id");--> statement-breakpoint
CREATE INDEX "assistant_grants_workspace_id_index" ON "assistant_grants" ("workspace_id");--> statement-breakpoint
CREATE INDEX "assistant_refresh_tokens_client_id_index" ON "assistant_refresh_tokens" ("client_id");--> statement-breakpoint
CREATE INDEX "assistant_refresh_tokens_session_id_index" ON "assistant_refresh_tokens" ("session_id");--> statement-breakpoint
CREATE INDEX "assistant_refresh_tokens_user_id_index" ON "assistant_refresh_tokens" ("user_id");--> statement-breakpoint
CREATE INDEX "assistant_refresh_tokens_authorization_code_id_index" ON "assistant_refresh_tokens" ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "assistant_resources_resource_id_index" ON "assistant_resources" ("resource_id");--> statement-breakpoint
CREATE INDEX "assistants_user_id_index" ON "assistants" ("user_id");--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ADD CONSTRAINT "assistant_access_tokens_client_id_assistants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "assistants"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ADD CONSTRAINT "assistant_access_tokens_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ADD CONSTRAINT "assistant_access_tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ADD CONSTRAINT "assistant_access_tokens_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_access_tokens" ADD CONSTRAINT "assistant_access_tokens_McjY4DWOVbr2_fkey" FOREIGN KEY ("refresh_id") REFERENCES "assistant_refresh_tokens"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_grants" ADD CONSTRAINT "assistant_grants_client_id_assistants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "assistants"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_grants" ADD CONSTRAINT "assistant_grants_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_grants" ADD CONSTRAINT "assistant_grants_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_refresh_tokens" ADD CONSTRAINT "assistant_refresh_tokens_client_id_assistants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "assistants"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_refresh_tokens" ADD CONSTRAINT "assistant_refresh_tokens_session_id_sessions_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "assistant_refresh_tokens" ADD CONSTRAINT "assistant_refresh_tokens_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_refresh_tokens" ADD CONSTRAINT "assistant_refresh_tokens_workspace_id_workspaces_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_resources" ADD CONSTRAINT "assistant_resources_client_id_assistants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "assistants"("client_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistant_resources" ADD CONSTRAINT "assistant_resources_resource_id_oauth_resources_identifier_fkey" FOREIGN KEY ("resource_id") REFERENCES "oauth_resources"("identifier") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assistants" ADD CONSTRAINT "assistants_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "assistant_access_tokens" AS PERMISSIVE FOR ALL TO "livery_app" USING ("assistant_access_tokens"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("assistant_access_tokens"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistant_access_tokens" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistant_assertions" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "assistant_grants" AS PERMISSIVE FOR ALL TO "livery_app" USING ("assistant_grants"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("assistant_grants"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistant_grants" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "workspace_isolation" ON "assistant_refresh_tokens" AS PERMISSIVE FOR ALL TO "livery_app" USING ("assistant_refresh_tokens"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid)) WITH CHECK ("assistant_refresh_tokens"."workspace_id" = (select nullif(current_setting('app.workspace_id', true), '')::uuid));--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistant_refresh_tokens" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistant_resources" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "assistants" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');--> statement-breakpoint
CREATE POLICY "auth_scope" ON "oauth_resources" AS PERMISSIVE FOR ALL TO "livery_app" USING (current_setting('app.auth_scope', true) = 'on') WITH CHECK (current_setting('app.auth_scope', true) = 'on');