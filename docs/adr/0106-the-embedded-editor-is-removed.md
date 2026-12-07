# The embedded editor is removed

Supersedes ADR 0032, 0034, 0037 and 0040, and ADR 0068 in part. Livery had two editors: the dashboard, where Members sign in, and the embedded editor, which a platform mounted in its own product so its customers' people could edit their Workspace without a Livery login, as Embed editors holding an Editor token. The product owner decided that platforms no longer mount Livery's editor: "Users should login through livery and edit their emails via its dashboard."

So a platform's customers are people in Livery like everyone else. The platform makes a Workspace for each customer (`POST /v1/workspaces` with an Account developer key, ADR 0068, which stays) and invites that customer's people to it, or its Owners and Admins do in the dashboard. They sign in to Livery and edit in the dashboard with the Role they were invited with.

- **One way in.** Access is Livery's own Roles (ADR 0048): Manager, Editor and Viewer, decided in Livery, recorded in the audit log by Member. A second identity, an Embed editor named by a token the platform signs, with a role worked out from the token's permissions, is gone, with the keys, origin rules and sessions that held it up.
- **One editor to keep good.** The embedded editor was a second app beside the dashboard (`apps/editor/src/embed/`), with its own pages, messages, session handling and routes (`/v1/embed/*`) that mirrored the Member routes. Each feature of the designer had to be built and tested twice; now it is built once.
- **Nothing outside Livery frames it.** Every page the API serves says `frame-ancestors 'none'`; `/embed` is just a path the dashboard doesn't know.

## What went

- `@livery/embed` (`packages/embed`, `mountEditor` and `embed.js`): no longer built, packed or published.
- The editor's embedded app (`apps/editor/src/embed/`, `embed.html` and its Vite entry), and the Account's Embedding page, its navigation item and the link to it on a Workspace's Advanced settings.
- In the API: `/v1/embed/*` (the Editor token exchange, `POST /v1/embed/sessions`, and every Embed editor route), Embed keys and allowed embed origins (`/v1/accounts/{accountId}/embed-keys` and `/embed-settings`), the `embed_editor` principal, its origin checks and CORS, its rate limits (`editor-limits.ts`), its test sends, its publishes and Publish requests, and the `frame-ancestors` an Account's origins set on `/embed`. The dev API no longer allows `http://localhost` as an embed origin.
- In the contract: `embedding.ts`, `embed-editing.ts`, `embed-publishing.ts`, `editor-token.ts` and `editor-token-types.ts`, `EmbedEditorActor`, the audit log's `actor` and `by=embed_editor`, a draft writer's `actor`, a Publish request's `source` (every request is a Member's now) and `discard_not_allowed`.
- `createEditorToken` and the `liverymail/server` entry it was the only thing in, and with it `jose` from the SDK, the contract and the API.
- `livery embed-key`.
- Stayline's host page and token endpoint (`pnpm --filter @livery/reference-app host`), and the staging smoke's embed steps: it now drafts and publishes signed in, as a Member does.
- The terms Embed editor, Embed key, Editor token and Editor session.

The migration `remove_embedding` drops `account_embed_keys`, `account_embed_settings` and `editor_sessions`, and the columns only Embed editors filled: `audit_events.actor`, `versions.author_email` and `versions.author_embed_key_id`, `test_mail_log.editor_id`, and `publish_requests.request_source` and `requested_by_editor`. Embed editors' test-send log rows and Publish requests are deleted, since they name no Member, and `member_id` is then required on both tables. A Version an Embed editor published keeps its number and content, with its author as a former Member; their audit log entries stay, with no Member or key.

**Existing Embed keys stop working.** Their rows are gone and nothing exchanges an Editor token any more, so whatever they signed is refused, and `/embed.js` is gone, so a page that still mounts the editor has nothing to mount. A platform that embedded the editor invites its customers' people to their Workspaces instead.

## What stays

- `POST /v1/workspaces` with an Account developer key, and its `invite` (ADR 0068).
- The audit log's sentences for `/v1/embed/…` writes and for the Account's Embed key and origin writes, so entries written before the removal still read in a Manager's words, as ADR 0080 kept its own.
- `superseded`, a Publish request's status, which a Member's request for the same parts still sets (ADR 0053).
