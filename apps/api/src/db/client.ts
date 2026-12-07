/**
 * The raw database client lives here and nowhere else.
 *
 * Everything outside this file reaches the database through `withWorkspace()`, which opens a
 * transaction scoped to one Workspace so Postgres row-level security applies. Oxlint's
 * `no-restricted-imports` rule bans the database drivers everywhere except this file.
 * The one other way in is `authAdapter()`, which Better Auth uses (docs/adr/0010).
 */
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { BetterAuthOptions, DBAdapter } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { sql } from "drizzle-orm";
import { drizzle as drizzleNodePostgres } from "drizzle-orm/node-postgres";
import { migrate as migrateNodePostgres } from "drizzle-orm/node-postgres/migrator";
import type { PgAsyncDatabase, PgAsyncTransaction, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { Pool } from "pg";

/** A transaction scoped to one Workspace. The only handle route code ever gets. */
export type WorkspaceTx = PgAsyncTransaction<PgQueryResultHKT>;

/** An open database. Opaque on purpose: query it with `withWorkspace()`. */
export interface Database {
  close(): Promise<void>;
}

/** The non-owner role the app runs as (created by the first migration). */
export const APP_ROLE = "livery_app";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const handles = new WeakMap<Database, PgAsyncDatabase<PgQueryResultHKT>>();

function wrap(drizzleDb: PgAsyncDatabase<PgQueryResultHKT>, close: () => Promise<void>): Database {
  const db: Database = { close };
  handles.set(db, drizzleDb);
  return db;
}

function handle(db: Database): PgAsyncDatabase<PgQueryResultHKT> {
  const drizzleDb = handles.get(db);
  if (!drizzleDb) throw new Error("Not a Livery database handle");
  return drizzleDb;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` in a transaction where RLS only shows rows of `workspaceId`, and the Account-scoped
 * rows of the Account that owns it (docs/adr/0048): its Account's own rows, never another's.
 * `set_config(..., true)` is transaction-local, so it is safe under PgBouncer transaction pooling.
 */
export async function withWorkspace<T>(
  db: Database,
  workspaceId: string,
  fn: (tx: WorkspaceTx) => Promise<T>,
): Promise<T> {
  return handle(db).transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    // The Workspace's own row is visible now, and names its Account.
    if (UUID.test(workspaceId)) {
      await tx.execute(
        sql`select set_config('app.account_id', coalesce((select account_id::text from workspaces where id = ${workspaceId}::uuid), ''), true)`,
      );
    }
    return fn(tx);
  });
}

/**
 * Runs `fn` in a transaction where RLS shows the rows of `accountId`: the Account, its Owners and
 * Admins, and its Workspaces' own rows (not their content, which takes `withWorkspace()`).
 */
export async function withAccount<T>(
  db: Database,
  accountId: string,
  fn: (tx: WorkspaceTx) => Promise<T>,
): Promise<T> {
  return handle(db).transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.account_id', ${accountId}, true)`);
    return fn(tx);
  });
}

/**
 * Inside `withAccount()`, shows `tx` the rows of one of the Account's Workspaces too, until the
 * next call or the transaction's end: how one transaction changes something in several of an
 * Account's Workspaces (removing a person from them all). The caller reads the Workspace's ID
 * from the Account's own rows, so it's one of this Account's.
 */
export async function enterWorkspace(tx: WorkspaceTx, workspaceId: string): Promise<void> {
  await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
}

/**
 * Runs `fn` in a transaction where RLS shows the rows of the person `userId` (docs/adr/0065):
 * their notification settings and the notifications waiting for them, nothing of any Workspace.
 */
export async function withPerson<T>(
  db: Database,
  userId: string,
  fn: (tx: WorkspaceTx) => Promise<T>,
): Promise<T> {
  return handle(db).transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}

/**
 * The worker's notification round (docs/adr/0065): each person and kind with notifications
 * waiting and no email of that kind sent to them since `since`, from `due_notifications()`, a
 * function the migrations define. It returns IDs and kinds only; each is then sent in its own
 * `withPerson()`.
 */
export async function dueNotifications(
  db: Database,
  since: Date,
): Promise<{ userId: string; kind: string }[]> {
  const rows = await handle(db).execute<{ user_id: string; kind: string }>(
    sql`select user_id, kind from due_notifications(${since.toISOString()}::timestamptz)`,
    "objects",
  );
  return rows.map((row) => ({ userId: row.user_id, kind: row.kind }));
}

/**
 * Runs `fn` in a transaction where the operator's plan script may write plans (docs/adr/0054):
 * the `plans_operator` policy lets this scope write them, and every other transaction only read
 * them. Only `plans.ts`'s operator functions call it.
 */
export async function asOperator<T>(db: Database, fn: (tx: WorkspaceTx) => Promise<T>): Promise<T> {
  return handle(db).transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.operator_scope', 'on', true)`);
    return fn(tx);
  });
}

/**
 * The Sent log's daily purge (docs/adr/0052): `purge_sent_emails()`, a function the migrations
 * define, clears recipients, subjects, HTML and error messages older than 30 days in every
 * Workspace. It is the one cross-Workspace write the app role can make, and it can only do that.
 * Returns how many rows it cleared.
 */
export async function purgeSentEmails(db: Database): Promise<number> {
  const rows = await handle(db).execute<{ purged: number }>(
    sql`select purge_sent_emails() as purged`,
    "objects",
  );
  return rows[0]?.purged ?? 0;
}

/**
 * The worker's domain check (docs/adr/0059): the Sending domains still waiting for their DNS
 * records, least recently checked first, from `pending_sending_domains()`, a function the
 * migrations define. It returns IDs only: each domain's Workspace (null for an Account's own,
 * docs/adr/0078) and Account. Each is then read and updated in its own `withWorkspace()` or
 * `withAccount()`.
 */
export async function pendingSendingDomains(
  db: Database,
): Promise<{ accountId: string; workspaceId: string | null }[]> {
  const rows = await handle(db).execute<{ workspace_id: string | null; account_id: string }>(
    sql`select workspace_id, account_id from pending_sending_domains()`,
    "objects",
  );
  return rows.map((row) => ({ accountId: row.account_id, workspaceId: row.workspace_id }));
}

type AuthAdapter = DBAdapter;

/**
 * Better Auth's database adapter. Every operation runs in its own transaction with
 * `app.auth_scope` on, which the `auth_scope` RLS policy turns into access to the auth tables
 * (users, sessions, Workspaces, members, invitations, API keys) across Workspaces, and to
 * nothing else. Templates, Themes, Slots and Versions have no such policy, so Better Auth can't
 * see them. Never call Better Auth from inside `withWorkspace()`: PGlite has one connection, and
 * the second transaction would wait for the first forever.
 *
 * `schema` maps Better Auth's model names to the tables in db/schema.ts.
 */
export function authAdapter(
  db: Database,
  schema: Record<string, unknown>,
): (options: BetterAuthOptions) => AuthAdapter {
  const drizzleDb = handle(db);
  const config = { provider: "pg", schema } as const;
  return (options) => {
    const unscoped = drizzleAdapter(drizzleDb, config)(options);
    const inAuthScope = <T>(fn: (adapter: AuthAdapter) => Promise<T>): Promise<T> =>
      drizzleDb.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.auth_scope', 'on', true)`);
        return fn(drizzleAdapter(tx, config)(options));
      });
    return {
      ...unscoped,
      create: (data) => inAuthScope((adapter) => adapter.create(data)),
      findOne: (data) => inAuthScope((adapter) => adapter.findOne(data)),
      findMany: (data) => inAuthScope((adapter) => adapter.findMany(data)),
      count: (data) => inAuthScope((adapter) => adapter.count(data)),
      update: (data) => inAuthScope((adapter) => adapter.update(data)),
      updateMany: (data) => inAuthScope((adapter) => adapter.updateMany(data)),
      delete: (data) => inAuthScope((adapter) => adapter.delete(data)),
      deleteMany: (data) => inAuthScope((adapter) => adapter.deleteMany(data)),
      consumeOne: (data) => inAuthScope((adapter) => adapter.consumeOne(data)),
      incrementOne: (data) => inAuthScope((adapter) => adapter.incrementOne(data)),
      transaction: (callback) => inAuthScope((adapter) => callback(adapter)),
    } satisfies AuthAdapter;
  };
}

/**
 * In-process Postgres (PGlite) for tests and local runs. Migrates as the superuser, then drops
 * to the app role for the rest of the session so RLS applies exactly as in production.
 * Pass `existing` to migrate a PGlite that's already set up (a test playing a particular host).
 */
export async function openPgliteDatabase(existing?: PGlite): Promise<Database> {
  const client = existing ?? (await PGlite.create());
  const drizzleDb = drizzlePglite({ client });
  await migratePglite(drizzleDb, { migrationsFolder });
  await client.exec(`set role ${APP_ROLE}`);
  return wrap(drizzleDb, () => client.close());
}

/** Applies migrations as the table owner. Never call this with the app role's credentials. */
export async function migratePostgres(ownerUrl: string): Promise<void> {
  const pool = new Pool({ connectionString: ownerUrl, max: 1 });
  try {
    await migrateNodePostgres(drizzleNodePostgres({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
}

/** Connects as the app role (`appUrl` must log in as, or as a member of, `livery_app`). */
export function openPostgresDatabase(appUrl: string): Database {
  const pool = new Pool({ connectionString: appUrl });
  const drizzleDb = drizzleNodePostgres({ client: pool });
  return wrap(drizzleDb, () => pool.end());
}
