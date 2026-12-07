# A Tenant editor's publish follows the most specific approval policy, and approval publishes only its level

A Tenant editor's `POST /v1/embed/publish` (ADR 0035) either publishes their level at once or becomes a Publish request (ADR 0022), by the level's approval policy, `tenantPublishing: "direct" | "approval"` (`apps/api/src/tenant-publishing.ts`):

- **Most specific wins.** A Tenant's own setting, else its Group's, else the Workspace's (`embed_settings.tenant_publishing`, `approval` by default). Groups and Tenants keep their own setting in a nullable `tenant_publishing` column (null inherits), so deleting the level drops it. A Group-scoped token reads the Group's, then the Workspace's.
- **People set it, signed in.** `PATCH /v1/embed-settings` (the Workspace's) and `PUT /v1/groups/{group}/tenant-publishing`, `PUT /v1/tenants/{tenant}/tenant-publishing` take a signed-in Admin or Owner, like `agentsMayPublish`: an agent with an Admin's key can't open the door for Tenant editors. Any member reads it (`GET /v1/tenant-publishing`).
- **A request is a Scoped publish waiting.** With `approval` the route answers 202 with the request: its `source` is `tenant_editor`, `scope` the level, `requestedBy` the Tenant editor as their Editor token named them. It snapshots the Scoped publish's candidate (published Version + the level's drafts) and runs the checks on it first, so a failing one is 422 and nothing is stored. A newer request or a direct publish of the same level marks the older pending one `superseded`.
- **Approving publishes that level, as reviewed.** It compares only the level's own draft paths with the snapshot (`levelSource`), so other levels' drafts, and Members' publishes of them in between, don't refuse it; any change to the level's own drafts is 409 `drafts_changed`. Then it's a Scoped publish in the approver's name (the Version records the level). If a Member's full publish already shipped those drafts, it's 409 `no_changes`. What it publishes is the snapshot's level paths over the Version published at approval, and `POST /v1/publish-requests/{requestId}/preview` renders exactly that for the reviewer.
- **Rejecting keeps their drafts.** The spec says rejected drafts stay drafts, so `discardChanges` on a Tenant editor's request is 400 `discard_not_allowed`, and the dashboard doesn't offer it there. An agent's request can still be rejected with its changes discarded.
- **The Tenant editor sees their level only.** `GET /v1/embed/publish-requests` lists their level's requests (pending, approved with the Version, rejected with the reason, superseded), the policy, and whether the level's drafts are live. They can't reach `/v1/publish-requests`, so they can't decide or see other levels'.
- **A failed check is an alert.** A Tenant editor's publish or request that fails its checks is written to `tenant_publish_failures` in a transaction of its own (the publish's rolls back), and the Alerts page lists them (`GET /v1/alerts/publish-failures`). Members' failed publishes aren't recorded: they see the findings themselves.

(Superseded by ADR 0068 and ADR 0069: the role a token's permissions give decides whether an Embed editor's publish waits, and the per-level policies, `tenant_publishing` and `tenant_publish_failures` are removed. Rejecting their request still keeps their drafts.)

## Considered options

- **Comparing the whole snapshot on approval**, as agents' requests do: any Member edit anywhere in the Workspace would refuse a Tenant's request, though approving publishes none of it.
- **One policy per Workspace only**: simpler, but spec #26 asks to trust some Tenants more than others.
- **Overrides in their own table**: no extra columns on `groups`/`tenants`, but a row to keep in step when a level is deleted, for one nullable value.
- **SDK alert events for failures**: they're summed per Template, Tenant, Version and error class and carry no person; a failed publish needs the Tenant editor and the findings.

## Consequences

- The default changed what `POST /v1/embed/publish` does: 202 and a request until an Admin chooses `direct`. Tests that need a direct publish set it first.
- `PublishRequest.requestedBy` is a union (`type: "member" | "tenant_editor"`) and `publish_requests.member_id` is nullable.
- Approving a Tenant editor's request isn't gated by agent rules: the approver is a person, and Tenant editors aren't agents.
