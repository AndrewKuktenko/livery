import type {
  AccountThemeField,
  AuditEvent,
  CommonContent,
  CommonMode,
  EmailDetailType,
  HeardFromSource,
  KeyKind,
  KeyMode,
  KeyScope,
  NotificationKind,
  Provider,
  PublishRequestStatus,
  PublishSelection,
  SendingDomainStatus,
  SendingMethod,
  SendingPauseReason,
  SentStatus,
  StarterContent,
  TemplateSource,
  VersionAuthor,
  VersionCheck,
  VersionDiff,
} from "@livery/contract";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/**
 * The Drizzle schema. After changing it, run `pnpm db:generate` and commit the SQL migration.
 *
 * Every table MUST be created with `pgTable.withRLS` and carry `workspaceIsolation(...)` (or,
 * for the auth tables only, `authScope()`; for an Account's own rows `accountIsolation()`, and
 * for a person's own `personIsolation()`). test/row-level-security.test.ts fails otherwise.
 */

/** The non-owner role the API connects as. Created in the first migration. */
export const appRole = pgRole("livery_app").existing();

/** Rows are visible only inside `withWorkspace()` for their own Workspace. */
export function workspaceIsolation(workspaceId: AnyPgColumn) {
  const sameWorkspace = sql`${workspaceId} = (select nullif(current_setting('app.workspace_id', true), '')::uuid)`;
  return pgPolicy("workspace_isolation", {
    as: "permissive",
    for: "all",
    to: appRole,
    using: sameWorkspace,
    withCheck: sameWorkspace,
  });
}

/**
 * Rows are visible only inside `withAccount()` for their own Account, and inside
 * `withWorkspace()` for one of the Account's Workspaces, which sets the Account too
 * (docs/adr/0048).
 */
export function accountIsolation(accountId: AnyPgColumn) {
  const sameAccount = sql`${accountId} = (select nullif(current_setting('app.account_id', true), '')::uuid)`;
  return pgPolicy("account_isolation", {
    as: "permissive",
    for: "all",
    to: appRole,
    using: sameAccount,
    withCheck: sameAccount,
  });
}

/**
 * For rows that belong to an Account or to one of its Workspaces (`workspace_id` null for the
 * Account's own): a Workspace's transaction sees its own rows and its Account's, never another
 * Workspace's; an Account's transaction sees only the Account's own (docs/adr/0051).
 */
export function workspaceOrAccountIsolation(workspaceId: AnyPgColumn, accountId: AnyPgColumn) {
  const visible = sql`(${workspaceId} is null and ${accountId} = (select nullif(current_setting('app.account_id', true), '')::uuid)) or ${workspaceId} = (select nullif(current_setting('app.workspace_id', true), '')::uuid)`;
  return pgPolicy("workspace_or_account_isolation", {
    as: "permissive",
    for: "all",
    to: appRole,
    using: visible,
    withCheck: visible,
  });
}

/**
 * Rows are visible only inside `withPerson()` for their own person (docs/adr/0065): a person's
 * own settings and the notifications waiting for them, from every Workspace they work in.
 */
export function personIsolation(userId: AnyPgColumn) {
  const samePerson = sql`${userId} = (select nullif(current_setting('app.user_id', true), '')::uuid)`;
  return pgPolicy("person_isolation", {
    as: "permissive",
    for: "all",
    to: appRole,
    using: samePerson,
    withCheck: samePerson,
  });
}

/**
 * Rows are visible inside the auth scope: the transactions `authAdapter()` (db/client.ts) runs
 * each Better Auth call in (docs/adr/0010). Only auth tables carry this policy, so Workspace content stays invisible to
 * Better Auth.
 */
export function authScope() {
  const inAuthScope = sql`current_setting('app.auth_scope', true) = 'on'`;
  return pgPolicy("auth_scope", {
    as: "permissive",
    for: "all",
    to: appRole,
    using: inAuthScope,
    withCheck: inAuthScope,
  });
}

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/*
 * Auth tables. Better Auth reads and writes them through the adapter in db/client.ts, under
 * Livery's names (auth/better-auth.ts holds the mapping). Property names are the field names
 * Better Auth uses: rename one here only together with that mapping.
 */

/** People who can sign in. Not owned by a Workspace: one person can belong to several. */
export const users = pgTable.withRLS(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [authScope()],
);

const userId = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

export const sessions = pgTable.withRLS(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    token: text("token").notNull().unique(),
    userId: userId(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    /** Unused by Livery (requests name their Workspace), but Better Auth's plugin needs it. */
    activeWorkspaceId: uuid("active_workspace_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId), authScope()],
);

/** How a person proves who they are: a password hash today, SSO providers later. */
export const credentials = pgTable.withRLS(
  "credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: userId(),
    providerId: text("provider_id").notNull(),
    /** The person's ID at the provider (for passwords, the user ID). */
    providerUserId: text("provider_user_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId), authScope()],
);

/** Short-lived tokens: magic links and email verification. */
export const verifications = pgTable.withRLS(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.identifier), authScope()],
);

/**
 * Plans (docs/adr/0054): what an Account on each may do. Every transaction reads them; only the
 * operator's plan script writes them, in `asOperator()` (db/client.ts). The migrations define
 * `free`, which every Account starts on.
 */
export const plans = pgTable.withRLS(
  "plans",
  {
    name: text("name").primaryKey(),
    /** Built-in sends a UTC calendar month, across the Account's Workspaces. */
    monthlyAllowance: integer("monthly_allowance").notNull(),
    /** Built-in sends a UTC day, across the Account's Workspaces. */
    dailyCap: integer("daily_cap").notNull(),
    /** How many Workspaces the Account may have. */
    workspaces: integer("workspaces").notNull(),
    /**
     * How many emails the Account may have, its common ones and its Workspaces' own (not their
     * copies of common ones); null for no limit (docs/adr/0116).
     */
    templates: integer("templates"),
    /**
     * How many people may edit in the Account, invitations waiting included; null for no limit
     * (docs/adr/0116).
     */
    editors: integer("editors"),
    createdAt: createdAt(),
  },
  () => [
    pgPolicy("plans_readable", {
      as: "permissive",
      for: "select",
      to: appRole,
      using: sql`true`,
    }),
    pgPolicy("plans_operator", {
      as: "permissive",
      for: "all",
      to: appRole,
      using: sql`current_setting('app.operator_scope', true) = 'on'`,
      withCheck: sql`current_setting('app.operator_scope', true) = 'on'`,
    }),
  ],
);

/**
 * Who owns Workspaces: a person, a company or a platform (docs/adr/0048). Signing up creates
 * one, named after the person. Its rows are isolated by `app.account_id`; the auth scope reads
 * them too, to find a signed-in person's Accounts.
 */
export const accounts = pgTable.withRLS(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** The plan it's on; set by the operator's plan script, not by billing (docs/adr/0054). */
    plan: text("plan")
      .notNull()
      .default("free")
      .references(() => plans.name),
    /**
     * When its Owners were last told it used 80% of a month's allowance (docs/adr/0054): at most
     * once a month.
     */
    allowanceNoticeAt: timestamp("allowance_notice_at", { withTimezone: true }),
    /** How its Workspaces send unless one chooses otherwise (docs/adr/0051). */
    sendingMethod: text("sending_method").$type<SendingMethod>().notNull().default("builtin"),
    /**
     * Set when Livery paused its built-in sending: above 5% bounces or 0.1% complaints over 7
     * days (docs/adr/0059). Only the operator script `resume-sending` clears it.
     */
    sendingPausedAt: timestamp("sending_paused_at", { withTimezone: true }),
    sendingPausedReason: text("sending_paused_reason").$type<SendingPauseReason>(),
    /** How its Owners heard of Livery, asked once on Emails; null until answered or skipped. */
    heardFrom: text("heard_from").$type<HeardFromSource>(),
    /** What they wrote beside it, if anything. */
    heardFromDetail: text("heard_from_detail"),
    createdAt: createdAt(),
  },
  (t) => [accountIsolation(t.id), authScope()],
);

/**
 * A person's role in an Account: `owner` or `admin` (auth/roles.ts). They act as Managers in
 * every Workspace of the Account without a `members` row there.
 */
export const accountMembers = pgTable.withRLS(
  "account_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    userId: userId(),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.accountId, t.userId),
    index().on(t.userId),
    accountIsolation(t.accountId),
    authScope(),
  ],
);

/**
 * Visible in its own `withWorkspace()`, to its Account's `withAccount()` (which lists and
 * creates them), and in the auth scope.
 */
export const workspaces = pgTable.withRLS(
  "workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /**
     * Its short readable name (`maple-court`), unique within the Account: an Account key names a
     * Workspace by its ID or this, and built-in sending sends from `<slug>@` (docs/adr/0062).
     * Better Auth requires the column; Livery never lets it look a Workspace up by it.
     */
    slug: text("slug").notNull(),
    /** Required by Better Auth's schema. Emails use the Theme's `logoUrl`, not this. */
    logo: text("logo"),
    metadata: text("metadata"),
    /**
     * The Theme fields it started with, copied from its Account's Brand (docs/adr/0063): part of
     * what counts as live before its first publish (docs/adr/0074). Empty for Livery's default.
     */
    startingTheme: jsonb("starting_theme").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    unique("workspaces_account_slug").on(t.accountId, t.slug),
    workspaceIsolation(t.id),
    accountIsolation(t.accountId),
    authScope(),
  ],
);

const workspaceId = () =>
  uuid("workspace_id")
    .notNull()
    .references(() => workspaces.id, { onDelete: "cascade" });

/**
 * A person's membership of a Workspace, with their Role: `manager`, `editor` or `viewer` (see
 * auth/roles.ts). The Account's Owners and Admins need none to act as Managers.
 */
export const members = pgTable.withRLS(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    userId: userId(),
    role: text("role").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique().on(t.workspaceId, t.userId),
    index().on(t.userId),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

export const invitations = pgTable.withRLS(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").notNull().default("pending"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /**
     * A SHA-256 hash of the secret in the email's link (docs/adr/0075), which proves the mailbox
     * and joins in one step. Null for invitations made before it, which join the old way.
     */
    tokenHash: text("token_hash"),
    /**
     * Set (`admin`) when joining also makes the invitee an Admin of the Workspace's Account: how
     * an Owner or Admin adds an Account admin who isn't in the Account yet (docs/adr/0087).
     */
    accountRole: text("account_role"),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.email),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

/**
 * API keys (docs/adr/0055): a `kind` (send or developer), a `mode` (live or test), and a `scope`,
 * a Workspace's or a whole Account's. A developer key's `metadata` names the member (and person)
 * it belongs to. Only a SHA-256 hash of the key is stored. Only the auth adapter reads them
 * across Workspaces; a Workspace's own transaction sees only its Workspace keys.
 */
export const apiKeys = pgTable.withRLS(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Better Auth's key configuration: the kind (`send` or `developer`). */
    configId: text("config_id").notNull().default("default"),
    kind: text("kind").$type<KeyKind>().notNull(),
    mode: text("mode").$type<KeyMode>().notNull(),
    scope: text("scope").$type<KeyScope>().notNull(),
    /** The Workspace's or the Account's ID, as the key's text names it (Better Auth's referenceId). */
    scopeId: uuid("scope_id").notNull(),
    /** Set for a Workspace key, null for an Account key. */
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    /** The Account it belongs to: its own, or its Workspace's. */
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name"),
    /** The key's first characters, to recognise it in a list. */
    start: text("start"),
    prefix: text("prefix"),
    /** SHA-256 of the key, base64url. */
    key: text("key").notNull().unique(),
    permissions: text("permissions"),
    metadata: text("metadata"),
    enabled: boolean("enabled").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastRequest: timestamp("last_request", { withTimezone: true }),
    remaining: integer("remaining"),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at", { withTimezone: true }),
    rateLimitEnabled: boolean("rate_limit_enabled").notNull().default(false),
    rateLimitTimeWindow: integer("rate_limit_time_window"),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.workspaceId),
    index().on(t.accountId),
    check(
      "api_keys_scope",
      sql`(${t.scope} = 'workspace' and ${t.workspaceId} = ${t.scopeId}) or (${t.scope} = 'account' and ${t.workspaceId} is null and ${t.accountId} = ${t.scopeId})`,
    ),
    workspaceIsolation(t.workspaceId),
    authScope(),
  ],
);

/**
 * One row per successful write, with who made it: a member (signed in, or through their CLI
 * key), or an SDK key. Written by the `recordWrites` middleware and
 * never changed.
 */
export const auditEvents = pgTable.withRLS(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    /** Not foreign keys: the log outlives removed members and revoked keys. */
    memberId: uuid("member_id"),
    keyId: uuid("key_id"),
    /** The connected assistant's name when one made the write (`key_id` is then its grant). */
    assistantName: text("assistant_name"),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    /** What was written, for review (see `AuditEvent` in the contract). Null on rows from before. */
    body: jsonb("body").$type<AuditEvent["body"]>(),
    change: jsonb("change").$type<AuditEvent["change"]>(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId, t.createdAt), workspaceIsolation(t.workspaceId)],
);

/**
 * The Account's audit log: one row per successful write to the Account itself (its keys,
 * people's roles, sending, common Templates, brand) and per Workspace made in it, with
 * the person who made it and the Account key when one did. Written by `recordWrites`, never
 * changed (docs/adr/0073).
 */
export const accountAuditEvents = pgTable.withRLS(
  "account_audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** Not foreign keys: the log outlives people who left and revoked keys. */
    userId: uuid("user_id"),
    keyId: uuid("key_id"),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    /** What was written, payloads and secrets left out, as in `audit_events`. */
    body: jsonb("body").$type<AuditEvent["body"]>(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.accountId, t.createdAt), accountIsolation(t.accountId)],
);

/** Template definitions, written only by `livery push`. */
export const templates = pgTable.withRLS(
  "templates",
  {
    workspaceId: workspaceId(),
    key: text("key").notNull(),
    schema: jsonb("schema").$type<Record<string, unknown>>().notNull(),
    sample: jsonb("sample").$type<Record<string, unknown>>().notNull(),
    /**
     * Only people publish changes to a critical Template (such as a password reset), never a
     * CLI key. Set by a signed-in Manager; `livery push` leaves it alone.
     */
    critical: boolean("critical").notNull().default(false),
    /** What people call the email in the editor; null shows its key as words. Never published. */
    name: text("name"),
    /**
     * Who defines its schema and sample: `code` (a push) or `editor` (New email and personal
     * details in the editor). A push makes it `code`; the editor never writes a `code` one's.
     */
    source: text("source").$type<TemplateSource>().notNull().default("code"),
    /**
     * Set on the Workspace's copy of its Account's common Template (docs/adr/0060). Deleting the
     * common Template leaves the copy as the Workspace's own email (null here).
     */
    commonTemplateId: uuid("common_template_id").references(() => commonTemplates.id, {
      onDelete: "set null",
    }),
    /** A copy's mode: `common` (the Account's email as it is) or `own` (changed here). */
    commonMode: text("common_mode").$type<CommonMode>(),
    /** The common revision a copy was made from, or last kept with "Keep mine". */
    commonBasedOn: integer("common_based_on"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] }), workspaceIsolation(t.workspaceId)],
);

/**
 * An Account's common Templates (docs/adr/0060): designed once in the Account area, published to
 * its Workspaces (all, new ones included, or the ones listed), where each gets a copy under
 * `key`. `draft` is what the Admin is editing; `published` the newest revision (`revision`, 0
 * before the first publish), which copies in `common` mode use. Both are `CommonContent`: a
 * `StarterContent` with its Locked Elements (docs/adr/0067).
 * Visible to the Account's transactions and to each of its Workspaces'.
 */
export const commonTemplates = pgTable.withRLS(
  "common_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    draft: jsonb("draft").$type<CommonContent>().notNull(),
    published: jsonb("published").$type<CommonContent>(),
    revision: integer("revision").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /**
     * Who published the newest revision: their Account membership's ID, which is their member ID
     * in every Workspace of the Account (docs/adr/0048), so each Workspace's Version names them.
     */
    publishedBy: uuid("published_by"),
    allWorkspaces: boolean("all_workspaces").notNull().default(true),
    /** With `all_workspaces` false: the Workspaces that get it. */
    workspaceIds: jsonb("workspace_ids").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.accountId, t.key), accountIsolation(t.accountId)],
);

/**
 * The fan-out of a common Template's newest revision (docs/adr/0060): one row per target
 * Workspace, `queued` until the worker's publish there is `done`; `retrying` after a failed
 * attempt the worker tries again, `failed` once it gives up (`error` says why, for the Admin).
 */
export const commonTemplateDeliveries = pgTable.withRLS(
  "common_template_deliveries",
  {
    commonTemplateId: uuid("common_template_id")
      .notNull()
      .references(() => commonTemplates.id, { onDelete: "cascade" }),
    workspaceId: workspaceId(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    status: text("status").$type<"queued" | "done" | "retrying" | "failed">().notNull(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.commonTemplateId, t.workspaceId] }),
    accountIsolation(t.accountId),
  ],
);

/**
 * A copy the Account took back from a Workspace (docs/adr/0085) whose removal isn't published
 * there yet. The row is written in the transaction that deletes the copy's drafts and deleted in
 * the one that publishes the removal, so a removal is never forgotten between the two: `queued`
 * until the worker's publish lands, `retrying` after a failed attempt it tries again, `failed`
 * once it gives up (`error` says why, for the Admin, who can send it again).
 */
export const commonTemplateRemovals = pgTable.withRLS(
  "common_template_removals",
  {
    commonTemplateId: uuid("common_template_id")
      .notNull()
      .references(() => commonTemplates.id, { onDelete: "cascade" }),
    workspaceId: workspaceId(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** The copy's Template key in the Workspace. */
    key: text("key").notNull(),
    /** Who took it back: the Admin's Account membership, the removal's publisher. */
    memberId: uuid("member_id").notNull(),
    status: text("status").$type<"queued" | "retrying" | "failed">().notNull(),
    error: text("error"),
    attempts: integer("attempts").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.commonTemplateId, t.workspaceId] }),
    accountIsolation(t.accountId),
  ],
);

/**
 * An Account's common templates: Starters in the New email gallery of every Workspace of it
 * ("Save as template for all workspaces"), saved and removed by its Owners and Admins.
 */
export const accountStarters = pgTable.withRLS(
  "account_starters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    content: jsonb("content").$type<StarterContent>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.accountId), accountIsolation(t.accountId)],
);

/**
 * An Account's Theme (docs/adr/0063), one row per field it sets: what each new Workspace of the
 * Account starts with, copied into the Workspace's own Theme when it's created.
 */
export const accountThemeFields = pgTable.withRLS(
  "account_theme_fields",
  {
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    field: text("field").$type<AccountThemeField>().notNull(),
    value: text("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.field] }), accountIsolation(t.accountId)],
);

/**
 * A Workspace's saved Starters ("Save as template"): an email's design, subject,
 * preview text and Element text, and its personal details, copied when saved, which "New email"
 * copies again. The built-in Starters aren't rows: they ship in `@livery/compile`.
 */
export const starters = pgTable.withRLS(
  "starters",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    /** `StarterContent` (contract): subject, preheader, design, texts, schema and sample. */
    content: jsonb("content").$type<StarterContent>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId), workspaceIsolation(t.workspaceId)],
);

/** The Workspace's MJML Layout. v1 has exactly one per Workspace. */
export const layouts = pgTable.withRLS(
  "layouts",
  {
    workspaceId: workspaceId().primaryKey(),
    mjml: text("mjml").notNull(),
  },
  (t) => [workspaceIsolation(t.workspaceId)],
);

/** Draft Theme field overrides, one per field: the Workspace's own value. */
export const themeOverrides = pgTable.withRLS(
  "theme_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    field: text("field").notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    unique("theme_overrides_field").on(t.workspaceId, t.field),
    workspaceIsolation(t.workspaceId),
  ],
);

/** Draft Slot overrides (Liquid source), one per Template, Slot and locale. */
export const slotOverrides = pgTable.withRLS(
  "slot_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    templateKey: text("template_key").notNull(),
    slot: text("slot").notNull(),
    locale: text("locale").notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    unique("slot_overrides_slot_locale").on(t.workspaceId, t.templateKey, t.slot, t.locale),
    workspaceIsolation(t.workspaceId),
  ],
);

/**
 * Draft Shared Slot overrides (Liquid source), one per Slot and locale: the Layout's own
 * Slots, which every Template without a Slot of that name reads (docs/adr/0044).
 */
export const sharedSlotOverrides = pgTable.withRLS(
  "shared_slot_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    slot: text("slot").notNull(),
    locale: text("locale").notNull(),
    value: text("value").notNull(),
  },
  (t) => [
    unique("shared_slot_overrides_slot_locale").on(t.workspaceId, t.slot, t.locale),
    workspaceIsolation(t.workspaceId),
  ],
);

/**
 * Draft Body designs, one per Template: the design's JSON as it was validated
 * (`BodyDesign` in the contract), so its draft path's value is exactly what was written. Its
 * Element Slots are rows of `slot_overrides`.
 */
export const bodyDesigns = pgTable.withRLS(
  "body_designs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    templateKey: text("template_key").notNull(),
    design: text("design").notNull(),
  },
  (t) => [
    unique("body_designs_template").on(t.workspaceId, t.templateKey),
    workspaceIsolation(t.workspaceId),
  ],
);

/**
 * Saved sections (docs/adr/0066): a named set of Elements with their text, a draft like the
 * rest (`sections/{id}` in the drafts). `content` is the `SectionContent` JSON as it was
 * validated, so its draft path's value is exactly what was written.
 */
export const savedSections = pgTable.withRLS(
  "saved_sections",
  {
    id: text("id").primaryKey(),
    workspaceId: workspaceId(),
    name: text("name").notNull(),
    content: text("content").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("saved_sections_workspace").on(t.workspaceId), workspaceIsolation(t.workspaceId)],
);

/**
 * An Account's Saved sections (docs/adr/0079): made in its common emails, held there as a copy or
 * synced. Not a draft of any Workspace: a common email's publish puts the section's Elements into
 * its revision, Locked, and `content` is the `SectionContent` JSON as it was validated.
 */
export const accountSections = pgTable.withRLS(
  "account_sections",
  {
    id: text("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    content: text("content").notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("account_sections_account").on(t.accountId), accountIsolation(t.accountId)],
);

/**
 * One row per publish or rollback. Immutable once written: the app role has no UPDATE or DELETE
 * on this table (migration `versions_immutable`).
 */
export const versions = pgTable.withRLS(
  "versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    number: integer("number").notNull(),
    bundleSha256: text("bundle_sha256").notNull(),
    authorType: text("author_type").$type<VersionAuthor["type"]>().notNull(),
    /** The member who published. */
    authorId: text("author_id").notNull(),
    /** The CLI key they published with; null when signed in. Not a foreign key, like the audit log. */
    authorKeyId: uuid("author_key_id"),
    /** The connected assistant's name when the member published through one; null otherwise. */
    authorName: text("author_name"),
    /** The drafts this Version was compiled from, as draft path → value. Diffs are taken here. */
    source: jsonb("source").$type<Record<string, string>>().notNull(),
    diff: jsonb("diff").$type<VersionDiff>().notNull(),
    checks: jsonb("checks").$type<VersionCheck[]>().notNull(),
    /** Set on rollbacks: the earlier Version whose content was republished. */
    rollbackTo: integer("rollback_to"),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.workspaceId, t.number), workspaceIsolation(t.workspaceId)],
);

/**
 * SDK alert events, one row per event in a posted batch. Only the fields of `AlertEvent`: never
 * payload data, recipients or error messages.
 */
export const alertEvents = pgTable.withRLS(
  "alert_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    templateKey: text("template_key").notNull(),
    /** Null when the SDK had no usable bundle. */
    version: integer("version"),
    errorClass: text("error_class").notNull(),
    count: integer("count").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [workspaceIsolation(t.workspaceId)],
);

/**
 * A member's own test address. Test sends reach it only once `verified_at` is set, through the
 * confirmation link emailed to it (the link carries a token; only its hash is stored).
 */
export const testAddresses = pgTable.withRLS(
  "test_addresses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    /**
     * A `members` row, or for an Account's Owner or Admin their `account_members` row, so not a
     * foreign key: removing a member deletes their test addresses (routes/workspaces.ts).
     */
    memberId: uuid("member_id").notNull(),
    /** Lower-cased. */
    email: text("email").notNull(),
    /** SHA-256 of the pending confirmation token; null once confirmed. */
    tokenHash: text("token_hash"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [unique().on(t.workspaceId, t.memberId, t.email), workspaceIsolation(t.workspaceId)],
);

/**
 * Every email a member had Livery send for them: test sends and test-address confirmations.
 * Rate limits count these rows; `sent_at` comes from the API's clock.
 */
export const testMailLog = pgTable.withRLS(
  "test_mail_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    /** Not a foreign key: the log outlives removed members. */
    memberId: uuid("member_id").notNull(),
    /** The CLI key that asked, or null when signed in. */
    keyId: uuid("key_id"),
    /** `test_send` or `confirmation`. */
    kind: text("kind").notNull(),
    recipient: text("recipient").notNull(),
    /** The Template sent; null for a confirmation. */
    templateKey: text("template_key"),
    /** The transport's message ID, once sent. */
    messageId: text("message_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index().on(t.workspaceId, t.kind, t.sentAt),
    index().on(t.memberId, t.kind, t.sentAt),
    workspaceIsolation(t.workspaceId),
  ],
);

/** Workspace-wide settings, one row per Workspace. No row means every setting is at its default. */
export const workspaceSettings = pgTable.withRLS(
  "workspace_settings",
  {
    workspaceId: workspaceId().primaryKey(),
    /**
     * CLI keys (agents) may publish, and their publish requests publish at once, as long as no
     * critical Template's email changes. Off by default.
     */
    agentsMayPublish: boolean("agents_may_publish").notNull().default(false),
    /** This Workspace's own Sending method; null follows its Account's (docs/adr/0051). */
    sendingMethod: text("sending_method").$type<SendingMethod>(),
    updatedAt: updatedAt(),
  },
  (t) => [workspaceIsolation(t.workspaceId)],
);

/**
 * A field an Account adds to every Workspace's details (docs/adr/0056), beside the fixed ones:
 * its label, the key Slots read it by (`workspace.<key>`) and its type. Each Workspace's value
 * is in `workspace_details`.
 */
export const accountDetailFields = pgTable.withRLS(
  "account_detail_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    label: text("label").notNull(),
    /** `DetailType` in the contract. */
    type: text("type").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.accountId, t.key), accountIsolation(t.accountId)],
);

/**
 * An Account's fields: values its app sends with every email (Move-out date), offered in every
 * email of every Workspace of it. `key` is what the app sends and the text reads, and never
 * changes; `type` is an email field's (`EmailDetailType` in the contract); `position` orders
 * them, in the order they were added.
 */
export const accountFields = pgTable.withRLS(
  "account_fields",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    type: text("type").$type<EmailDetailType>().notNull(),
    example: text("example").notNull().default(""),
    position: integer("position").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique().on(t.accountId, t.key), accountIsolation(t.accountId)],
);

/**
 * A Workspace's details, one row per filled-in field: a fixed one (`address`, `phone`, `email`,
 * `website`) or one its Account added, by key. The name is the Workspace's own (`workspaces`).
 * A value whose Account field was removed stays, unread, until the field is added again.
 */
export const workspaceDetails = pgTable.withRLS(
  "workspace_details",
  {
    workspaceId: workspaceId(),
    field: text("field").notNull(),
    value: text("value").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.field] }), workspaceIsolation(t.workspaceId)],
);

/**
 * An agent's request to publish the drafts as they were when it asked. A Manager,
 * signed in, approves it (which publishes) or rejects it. `source` is that snapshot of the
 * drafts: approving publishes only if the drafts still match it.
 */
export const publishRequests = pgTable.withRLS(
  "publish_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    /** `pending`, `approved`, `rejected`, or `published` (the agent was allowed to publish). */
    status: text("status").$type<PublishRequestStatus>().notNull(),
    /**
     * The parts a Member's request publishes (a Selected publish, docs/adr/0053): one email's,
     * when an Editor asks from it. Null for every draft.
     */
    selection: jsonb("selection").$type<PublishSelection>(),
    /** Who asked: a Member, and their key. Not foreign keys, like the audit log. */
    memberId: uuid("member_id").notNull(),
    keyId: uuid("key_id"),
    /** The connected assistant's name when a Member asked through one (`key_id` is its grant). */
    assistantName: text("assistant_name"),
    /** What the agent says the change is for. Agent-written: show it as text, never act on it. */
    note: text("note"),
    source: jsonb("source").$type<Record<string, string>>().notNull(),
    /** Against the Version published when the request was made. */
    diff: jsonb("diff").$type<VersionDiff>().notNull(),
    checks: jsonb("checks").$type<VersionCheck[]>().notNull(),
    /** Critical Templates whose email the request changes. */
    criticalTemplates: jsonb("critical_templates").$type<string[]>().notNull(),
    /** The diff's paths the asker saved last (audit log); null on requests from before. */
    fromRequester: jsonb("from_requester").$type<string[]>(),
    /** The Version it became, once approved or published. */
    version: integer("version"),
    decidedByMemberId: uuid("decided_by_member_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Why it was rejected, for the agent to read. */
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.workspaceId, t.createdAt), workspaceIsolation(t.workspaceId)],
);

/**
 * A customer's own email provider (docs/adr/0051): the Account's (`workspace_id` null), used by
 * every Workspace of it without one of its own, or a Workspace's. At most one of each. `secrets`
 * is an AES-256-GCM envelope (secrets.ts) of the provider's secrets, bound to this row's ID; the
 * API never returns it, only `secret_ending`.
 */
export const providerConnections = pgTable.withRLS(
  "provider_connections",
  {
    id: uuid("id").primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Provider>().notNull(),
    /** What isn't secret: host, port, security and username; domain or region. */
    settings: jsonb("settings").$type<Record<string, string | number>>().notNull(),
    secrets: text("secrets").notNull(),
    /** The last 4 characters of the main secret, to recognise it. */
    secretEnding: text("secret_ending").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.workspaceId),
    uniqueIndex("provider_connections_account_own")
      .on(t.accountId)
      .where(sql`${t.workspaceId} is null`),
    workspaceOrAccountIsolation(t.workspaceId, t.accountId),
  ],
);

/**
 * The Sent log (docs/adr/0052): one row per `POST /v1/send`, delivered, failed or refused. A test
 * key's rows (`test`) are the Test inbox and keep the rendered HTML; real sends keep none.
 * `created_at` comes from the API's clock. After 30 days `purge_sent_emails()` (a migration)
 * clears the recipient, subject, HTML and error message and keeps the rest, for counts.
 */
export const sentEmails = pgTable.withRLS(
  "sent_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: workspaceId(),
    templateKey: text("template_key").notNull(),
    /** The Version that rendered it; null when it couldn't render. */
    version: integer("version"),
    recipient: text("recipient"),
    subject: text("subject"),
    html: text("html"),
    status: text("status").$type<SentStatus>().notNull(),
    test: boolean("test").notNull(),
    /** A Send test from the editor (docs/adr/0057): its drafts, to the sender's own address. */
    testSend: boolean("test_send").notNull().default(false),
    /** `builtin` or `provider`; null for a test key's send, which never leaves Livery, and a Send test. */
    method: text("method").$type<"builtin" | "provider">(),
    provider: text("provider").$type<Provider>(),
    /** The provider's ID for the email. */
    messageId: text("message_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    /** The send key that asked. Not a foreign key: the log outlives revoked keys. */
    keyId: uuid("key_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
  },
  (t) => [
    index().on(t.workspaceId, t.test, t.createdAt),
    index().on(t.createdAt),
    workspaceIsolation(t.workspaceId),
  ],
);

/**
 * A Sending domain for built-in sending (docs/adr/0059): the Account's (`workspace_id` null,
 * docs/adr/0078), which every Workspace of it without a verified one of its own sends from, or a
 * Workspace's own. At most one of each. It holds the address emails come from once verified, and
 * what SES said about the domain's DNS records when last asked. A domain belongs to one Account
 * or Workspace at a time (the unique index sees every row, which RLS hides); a failed one frees it.
 */
export const sendingDomains = pgTable.withRLS(
  "sending_domains",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => workspaces.id, { onDelete: "cascade" }),
    domain: text("domain").notNull(),
    fromAddress: text("from_address").notNull(),
    status: text("status").$type<SendingDomainStatus>().notNull(),
    /** SES's Easy DKIM tokens: one CNAME each. */
    dkimTokens: jsonb("dkim_tokens").$type<string[]>().notNull(),
    dkimStatus: text("dkim_status").$type<SendingDomainStatus>().notNull(),
    /** The custom MAIL FROM domain's MX and SPF records. */
    mailFromStatus: text("mail_from_status").$type<SendingDomainStatus>().notNull(),
    /** SES's feedback host the MAIL FROM MX names, such as feedback-smtp.eu-west-1.amazonses.com. */
    mailFromMx: text("mail_from_mx").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique().on(t.workspaceId),
    uniqueIndex("sending_domains_account_own")
      .on(t.accountId)
      .where(sql`${t.workspaceId} is null`),
    uniqueIndex("sending_domains_domain_in_use")
      .on(t.domain)
      .where(sql`${t.status} <> 'failed'`),
    workspaceOrAccountIsolation(t.workspaceId, t.accountId),
  ],
);

/**
 * Built-in sending's counts, per Account (docs/adr/0059): one `sent` row per email handed to SES
 * (`own_domain` when it came from a verified Sending domain), and one `bounce` or `complaint` row
 * per SES notification. They name no recipient, so all the Account's Workspaces may see them:
 * the daily cap and the 7-day bounce and complaint rates count across the Account.
 * `notification_id` is the SNS message's, so a notification delivered twice counts once.
 */
export const sendingEvents = pgTable.withRLS(
  "sending_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    workspaceId: workspaceId(),
    kind: text("kind").$type<"sent" | "bounce" | "complaint">().notNull(),
    ownDomain: boolean("own_domain").notNull().default(false),
    notificationId: text("notification_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index().on(t.accountId, t.kind, t.createdAt),
    uniqueIndex("sending_events_notification").on(t.notificationId),
    accountIsolation(t.accountId),
  ],
);

/**
 * Which notification emails a person turned off, or on again (docs/adr/0065): one row per kind
 * they changed. A kind with no row is on.
 */
export const notificationSettings = pgTable.withRLS(
  "notification_settings",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NotificationKind>().notNull(),
    on: boolean("on").notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] }), personIsolation(t.userId)],
);

/** What a notification email says about one thing, and where its button goes. */
export interface NotificationItem {
  /** The email's subject when it's the only thing in it: "Ada asked you to publish Welcome". */
  subject: string;
  /** A sentence or two more, under the subject. */
  text: string;
  /** The page it's about. */
  url: string;
  /** The page that lists every one of its kind, for an email listing several. */
  hub: string;
  /**
   * Why the person gets it: a Manager of the Workspace, a Member of it, an Owner of the Account.
   * A row still waiting when that's no longer so isn't sent. Rows written before it have none.
   */
  for?: { workspaceId: string; role: "manager" | "member" } | { accountId: string; role: "owner" };
}

/**
 * Notification emails, one row per thing to tell a person (docs/adr/0065). A row waits
 * (`sent_at` null) while an email of its kind went to them in the last 10 minutes; the next email
 * of that kind lists every row waiting. Sent rows are kept a day, then deleted.
 */
export const notifications = pgTable.withRLS(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<NotificationKind>().notNull(),
    /** Where it goes: the person's sign-in email when it happened. */
    address: text("address").notNull(),
    item: jsonb("item").$type<NotificationItem>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index().on(t.userId, t.kind, t.sentAt), personIsolation(t.userId)],
);

/**
 * A person who dismissed Getting started in a Workspace (spec #50): it stays gone for them on
 * every device. One row per person per Workspace.
 */
export const gettingStartedDismissals = pgTable.withRLS(
  "getting_started_dismissals",
  {
    workspaceId: workspaceId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dismissedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), workspaceIsolation(t.workspaceId)],
);
