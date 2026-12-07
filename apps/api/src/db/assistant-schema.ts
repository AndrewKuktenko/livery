/**
 * The OAuth tables behind connected assistants (docs/adr/0033). Better Auth's oauth-provider
 * plugin (through `@better-auth/mcp`) owns them and reaches them only through `authAdapter()`,
 * like the other auth tables (docs/adr/0010); auth/better-auth.ts maps its models onto these
 * names. Property names are Better Auth's field names (OAuth's own `client` among them, hence
 * the glossary-allowlist.txt entry): rename one only together with that mapping.
 *
 * A grant and its tokens belong to one Workspace (`workspace_id`, Better Auth's `referenceId`),
 * so they carry `workspaceIsolation` beside `authScope`. Assistants (OAuth clients), resources and
 * assertion IDs belong to no Workspace and carry `authScope` only, like `users`.
 */
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { authScope, sessions, users, workspaceIsolation, workspaces } from "./schema.ts";

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

/** A registered assistant: an OAuth client, from dynamic client registration (RFC 7591). */
export const assistants = pgTable.withRLS(
  "assistants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull().unique(),
    /** Encrypted with the auth secret; public clients (most assistants) have none. */
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    createdAt: at("created_at").defaultNow(),
    updatedAt: at("updated_at").defaultNow(),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    /** Better Auth's owner of a client; unused, since assistants register themselves. */
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (t) => [index().on(t.userId), authScope()],
);

const clientId = () =>
  text("client_id")
    .notNull()
    .references(() => assistants.clientId, { onDelete: "cascade" });
const userId = () => uuid("user_id").references(() => users.id, { onDelete: "cascade" });
const sessionId = () => uuid("session_id").references(() => sessions.id, { onDelete: "set null" });
/** Better Auth's `referenceId`: the Workspace the Member chose on the consent screen. */
const workspaceId = () =>
  uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" });

/** A protected resource tokens are issued for: Livery's `/mcp` (RFC 8707, RFC 9728). */
export const oauthResources = pgTable.withRLS(
  "oauth_resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull().unique(),
    name: text("name").notNull(),
    accessTokenTtl: integer("access_token_ttl"),
    refreshTokenTtl: integer("refresh_token_ttl"),
    signingAlgorithm: text("signing_algorithm"),
    signingKeyId: text("signing_key_id"),
    allowedScopes: text("allowed_scopes").array(),
    customClaims: jsonb("custom_claims"),
    dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
    disabled: boolean("disabled").default(false),
    createdAt: at("created_at").defaultNow(),
    updatedAt: at("updated_at").defaultNow(),
    policyVersion: integer("policy_version").default(1),
    metadata: jsonb("metadata"),
  },
  () => [authScope()],
);

/** Which resources an assistant may ask tokens for. */
export const assistantResources = pgTable.withRLS(
  "assistant_resources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: at("created_at").defaultNow(),
  },
  (t) => [unique().on(t.clientId, t.resourceId), index().on(t.resourceId), authScope()],
);

/**
 * A grant: a Member's consent for one assistant in one Workspace. Revoking it deletes it with
 * its tokens. `lastUsedAt` is Livery's own field (the `livery-assistants` plugin declares it).
 */
export const assistantGrants = pgTable.withRLS(
  "assistant_grants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    userId: userId(),
    workspaceId: workspaceId(),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    lastUsedAt: at("last_used_at"),
    createdAt: createdAt(),
    /** Set by Better Auth when consent is given again; `lastUsedAt` doesn't move it. */
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index().on(t.clientId),
    index().on(t.userId),
    index().on(t.workspaceId),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

/** Rotating refresh tokens; only a SHA-256 hash of each is stored. */
export const assistantRefreshTokens = pgTable.withRLS(
  "assistant_refresh_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    clientId: clientId(),
    sessionId: sessionId(),
    userId: userId().notNull(),
    workspaceId: workspaceId(),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    revoked: at("revoked"),
    rotatedAt: at("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: at("rotation_replay_expires_at"),
    authTime: at("auth_time"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    index().on(t.clientId),
    index().on(t.sessionId),
    index().on(t.userId),
    index().on(t.authorizationCodeId),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

/** Opaque access tokens (1 hour); only a SHA-256 hash of each is stored. */
export const assistantAccessTokens = pgTable.withRLS(
  "assistant_access_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    clientId: clientId(),
    sessionId: sessionId(),
    userId: userId(),
    workspaceId: workspaceId(),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: uuid("refresh_id").references(() => assistantRefreshTokens.id, {
      onDelete: "cascade",
    }),
    expiresAt: at("expires_at").notNull(),
    createdAt: createdAt(),
    revoked: at("revoked"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (t) => [
    index().on(t.clientId),
    index().on(t.sessionId),
    index().on(t.userId),
    index().on(t.authorizationCodeId),
    index().on(t.refreshId),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

/** Used `private_key_jwt` assertion IDs (the row ID is a digest, not a UUID). */
export const assistantAssertions = pgTable.withRLS(
  "assistant_assertions",
  {
    id: text("id").primaryKey(),
    expiresAt: at("expires_at").notNull(),
  },
  () => [authScope()],
);
