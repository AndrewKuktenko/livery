# Workspace isolation through one opaque database handle and RLS

Route code never holds a query-capable database object. `apps/api/src/db/client.ts` returns an opaque `Database`, and the only way to query is `withWorkspace(db, workspaceId, tx => ...)`, which opens a transaction and sets `app.workspace_id` with `set_config(..., true)`. Every table is created with `pgTable.withRLS` and a `workspace_isolation` policy for the `livery_app` role, and the app connects as that role, which neither owns tables nor bypasses RLS. In PGlite the harness migrates as the superuser and then `SET ROLE livery_app`; on real Postgres the app logs in as `livery_app`. Oxlint bans importing the database drivers anywhere but `client.ts`, and `test/row-level-security.test.ts` fails if any table lacks RLS or a policy.

Resolving an API key has to happen before the Workspace is known, so RLS would hide the row. Instead of a privileged second connection, the `livery_workspace_for_api_key(hash)` SECURITY DEFINER function (owned by the migration owner) returns only the Workspace ID. It is the one sanctioned cross-Workspace read; any new one should follow the same pattern and be named here.

(Superseded in part by ADR 0010: Better Auth now resolves keys and sessions through the `auth_scope` policy on the auth tables, and the function is dropped. Content tables still have only `workspace_isolation`.)

## Considered options

- App-level `where workspace_id = ...` only: one forgotten filter leaks data.
- RLS with the owner role and `FORCE ROW LEVEL SECURITY`: superusers (PGlite's only user) still bypass it, so the tests would prove nothing.
