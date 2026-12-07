# Better Auth runs in an auth scope, behind one adapter module

Better Auth owns people, sessions, Workspaces (its organization plugin), members, invitations and API keys, and it has to read them before any Workspace is known: a sign-in looks a person up by email, and a key is verified by its hash. So its Drizzle adapter can't go through `withWorkspace()`. Instead, `authAdapter()` in `apps/api/src/db/client.ts` wraps it so that every Better Auth operation runs in its own transaction with `app.auth_scope` on. The auth tables (`users`, `sessions`, `credentials`, `verifications`, `workspaces`, `members`, `invitations`, `api_keys`, and the OAuth tables of ADR 0033 in `db/assistant-schema.ts`) carry an `auth_scope` RLS policy, next to `workspace_isolation` where a row belongs to a Workspace; content tables (Templates, Themes, Slots, Layouts, Versions, the audit log) don't, so Better Auth can't see them. This replaces the `livery_workspace_for_api_key` SECURITY DEFINER function from ADR 0002, which the auth migration drops.

All Better Auth code lives in `apps/api/src/auth/better-auth.ts`, the only file allowed to say "organization" and "account". It maps Better Auth's models onto Livery's tables (`organization` → `workspaces`, `account` → `credentials`, `organizationId` → `workspace_id`, an API key's `referenceId` → `workspace_id`) and exports a small Livery-shaped `Auth` interface. Only the sign-up, sign-in, magic link, sign-out and get-session endpoints are served (under `/v1/auth`), plus the OAuth endpoints and discovery documents assistants use (ADR 0033); member, invitation and key operations go through Livery routes that check roles first and then call Better Auth server-side. Serving Better Auth's own organization and API key endpoints would expose "organization" in the public API and a second, differently-checked way to mint keys.

## Considered options

- A second database role or connection for auth with its own grants: stronger separation, but PGlite has one connection and the app would need two pools in production for little gain, since route code can't reach either without importing `client.ts`.
- Opening the auth tables to every app transaction (`using (true)`): simplest, but Workspace-owned rows (members, keys, invitations) would lose the RLS backstop.
- Keeping our own API key table and hashing: the spec picks Better Auth's api-key plugin. It stores SHA-256 (base64url) by default, which was the open question in `research/STACK.md`.

## Consequences

- Never call Better Auth (anything on `Auth`) inside a `withWorkspace()` callback. On PGlite the second transaction waits on the first forever.
- Each Better Auth adapter call is a transaction; a sign-in is several. Fine at our scale; revisit if auth latency shows up.
- API keys are Workspace-owned in Better Auth terms (`references: "organization"`), with two configurations: `sdk` (prefix `lv_sdk_`) and `cli` (prefix `lv_cli_`, `metadata.memberId` names the member). Key rate limiting is off: the SDK polls every minute.
- Upgrading Better Auth means re-checking the field mapping against its schema (the Drizzle property names in `db/schema.ts` must equal its field names) and the list of served paths.
