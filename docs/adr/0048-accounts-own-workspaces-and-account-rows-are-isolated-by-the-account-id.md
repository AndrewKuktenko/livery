# Accounts own Workspaces, and Account rows are isolated by the Account ID

Until v3 the Workspace was the paying customer: whoever created one became its Owner, and a platform with many clients put them all in one Workspace as Groups and Tenants. v3 adds the Account above it. A person signs up and gets an Account named after them, with them as its Owner and a first Workspace of the same name. The Account's Owners and Admins create more Workspaces (`POST /v1/workspaces`, which now needs one of them) and invite people into each. Everyone else sees only the Workspaces they were invited to.

The Account is Livery's own table, `accounts`, with `account_members` (`owner` or `admin`) and `workspaces.account_id`. Better Auth still calls a Workspace an organization and owns its members and invitations, but it never creates Workspaces any more: `apps/api/src/workspaces.ts` writes them in `withAccount()`. Someone who signs up with an invitation waiting gets an Account with no Workspace, since they came to join someone else's Workspace (amended by the v3 final review, #77: with no Account at all, someone whose invitation lapsed could never make a Workspace); the sign-up hook in `auth/better-auth.ts` only notes new people, and `Auth.handle()` gives each an Account once the request is served, outside Better Auth's transaction.

## Roles

Workspace roles become **Manager**, **Editor** and **Viewer** (`auth/roles.ts`). Viewers read and send themselves tests; Editors also draft and ask for a publish, which is a Publish request a Manager approves (ADR 0022's request, reused); Managers publish, roll back, invite, and manage Locks, Workspace keys, settings and embedding. An Account's Owners and Admins act as Managers in every Workspace of it, resolved in `findMember()` with no `members` row: their Account membership's ID is then their member ID in that Workspace, so drafts, Versions, Locks and the audit log name them, and a CLI key they make there belongs to it. Taking their Account role away takes every such Workspace and key with it. In the Account itself Admins see its Workspaces and people, create Workspaces and make other Admins; only Owners make Owners, and the last Owner stays one.

Better Auth's permission-checked endpoints (inviting, changing and removing members, creating keys) look for the caller's `members` row, which an Account's Owners and Admins don't have, so Livery checks roles itself and writes those rows through Better Auth's adapter. Keys keep Better Auth's format (prefix, 64 letters, SHA-256), so its own verification still accepts them. `test_addresses.member_id` is no longer a foreign key to `members`, since it may hold an Account membership's ID; removing a member deletes their test addresses in the route instead.

## Row-level security

Account rows carry a new policy, `accountIsolation`, on `current_setting('app.account_id')`. `withAccount(db, accountId, fn)` sets it, and sees the Account, its Owners and Admins, and its Workspaces' own rows (not their content). `withWorkspace()` sets `app.workspace_id` and then its Workspace's `app.account_id`, so a Workspace's transaction can read its own Account's rows (such as the common Templates to come) and never another Account's. It also sees its sibling Workspaces' rows in `workspaces`, but none of their content, which stays behind `workspaceIsolation`. The Account tables also carry `authScope()`, because finding a signed-in person's Accounts spans Accounts; only the auth adapter reads them that way.

## Considered options

- **A `members` row for every Owner and Admin in every Workspace**: no new resolution path, but every new Workspace and every Admin would have to fan rows out, and removing an Admin would have to find them all. Rows that only mirror an Account role drift.
- **Better Auth's organizations as Accounts, with teams as Workspaces**: Workspace content is keyed by `workspace_id` everywhere, and Better Auth's teams have no roles of their own.
- **A person-scoped policy (`app.user_id`) for a person's Accounts**: one more kind of scope for a lookup the auth scope already does.

## Consequences

- Sign-up always ends in a Workspace: `pnpm dev` seeds the dev person's Account, "Dev", and seeds its first Workspace rather than making one.
- The editor shows the Account area (Workspaces, People) only to an Account's Owners and Admins; someone invited to one Workspace never sees the inviter's, only their own, which starts empty.
- Migrating existing Workspaces gives each an Account of its own, named after it, with its Owners and Admins as the Account's and as Managers.
