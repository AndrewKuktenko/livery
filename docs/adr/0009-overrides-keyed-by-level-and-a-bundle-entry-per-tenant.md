# Overrides are keyed by level, picked with `?group=` / `?tenant=`, and publish writes an entry per Tenant

Groups and Tenants are optional rows (`groups`, `tenants`) addressed everywhere in the API and the SDK by an external ID, the Workspace's own ID for them, unique per level within the Workspace. Livery's UUIDs never leave the database. `PUT /v1/groups/{id}` and `PUT /v1/tenants/{id}` create or update a level by that ID, so a platform syncs its own Groups and Tenants without first asking which exist; an update keeps the level's overrides. Theme and Slot overrides live in the same two tables as before, with nullable `group_id` and `tenant_id` columns: both null means the Workspace, and a check constraint allows at most one. Uniqueness uses `UNIQUE NULLS NOT DISTINCT` (Postgres 15+) so the Workspace row is unique too and `ON CONFLICT` upserts work at every level. Foreign keys cascade, so deleting a Group or Tenant deletes its overrides. Deleting a Group moves its Tenants directly under the Workspace (`ON DELETE SET NULL`) instead of refusing.

The existing override routes choose their level with a query parameter: `PUT /v1/theme/primaryColor?tenant=724`, `DELETE` on the same path to clear it, and `GET /v1/theme?tenant=724` or `GET /v1/templates/{key}/slots?tenant=724` to read every resolved value with its `source` (`default`, `workspace`, `group` or `tenant`; Slots also report the locale used). No parameter means the Workspace, so single-level Workspaces see no change. The read routes call the same pure functions publish uses (`resolveFields` in `packages/compile/src/resolve.ts`, `resolveSlotsWithLevel` in `locales.ts`), so the editor shows what publish will compile.

Publish compiles a full entry for the Workspace (`default`), every Group and every Tenant. Each Tenant entry records its Group's external ID, so the SDK's fallback (#8) can step Tenant → Group → default without asking Livery. Entries that resolve to the same Theme and Slots share one MJML compile. The SDK parses each entry's Liquid lazily, on its first render. Sender fields come from the entry that rendered.

(Superseded by ADR 0069: Groups and Tenants are removed. Overrides are the Workspace's own, no route takes `?group=` or `?tenant=`, and the bundle has one entry.)

## Considered options

- Nested routes per level (`/v1/tenants/{id}/theme/{field}`): about three times as many routes for the same handlers, and the MCP tools would need one tool per level.
- One `level` text column (`workspace`, `group:<uuid>`, ...): no foreign keys, so deleting a Tenant would leave orphaned overrides.
- Bundle entries that hold only a Tenant's differences: much smaller bundles, but the SDK would have to resolve inheritance and splice Slots at send time, which moves compile logic into customers' processes. Worth revisiting if bundles for Workspaces with hundreds of Tenants get too large to poll.
