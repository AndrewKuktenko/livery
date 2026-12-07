# Every member manages their own CLI keys; key storage stays behind the auth adapter

ADR 0011 gives key management to Admins and Owners ("manageKeys") and says routes that need more than drafting opt in with `requirePermission(...)`. Keys are the exception: any member, Editors included, creates, lists, rotates and revokes their own CLI keys, signed in. Admins and Owners manage every key, SDK keys and other members' CLI keys among them. The rule is one function, `mayManage` in `apps/api/src/routes/keys.ts`, because "own" depends on the key, which a route-level permission can't see.

We allow it because a CLI key is how an Editor works outside the browser: `livery login` takes one, and so does the local MCP server. Without it an Editor would have to ask an Admin to mint a key in their name and send it over, which puts the secret in a chat. It gives the Editor nothing new: a CLI key carries its member's current role (ADR 0011), and agents can't publish without approval (ADR 0022). Minting still needs a signed-in person, so a leaked CLI key can't make more.

**Amended by the v3 final review (#77).** Spec #50 says Managers create Workspace keys, so only a Manager makes one now, a developer key for themselves included (403 `forbidden` for anyone else). An Editor still sees, rotates and revokes their own developer keys, such as one made while they were a Manager, which carries their current role; an Editor who wants an assistant connects it (ADR 0033), which needs no secret passed around. And only its own person rotates a developer key (403 `not_your_key`): the new secret acts as them, so a Manager or Account Admin who rotated someone else's would get a key that impersonates them (an Owner's Account key acts as an Owner). Anyone who may manage a key can still revoke it.

The keys route reads and revokes keys through the `Auth` interface (`listKeys`, `revokeKey`), like members and invitations. Only `apps/api/src/auth/better-auth.ts` knows that Better Auth stores keys in `api_keys`, keeps the key type in `configId` and the owning member in JSON `metadata` (ADR 0010). Revoking deletes the row through Better Auth's adapter rather than its `deleteApiKey` endpoint, whose own role check doesn't know about "your own CLI key".

## Considered options

- **Only Admins and Owners manage keys** (ADR 0011 as written): simpler, but every Editor who uses the CLI or MCP needs an Admin to hand them a secret.
- **A `manageOwnKeys` permission in `auth/roles.ts`**: every role would have it, so it says nothing a role table can check; the "own" test still has to run in the handler.

## Consequences

- The editor's API keys page shows every member a "Create CLI key" action and their own CLI keys; Admins and Owners also see SDK keys and everyone's keys.
- Removing a member stops their CLI keys at once (they resolve to no member), but the rows stay until an Admin revokes them.
