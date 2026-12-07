# A Workspace's slug is its name in words, unique within its Account

Before v3 the slug was something only Better Auth needed: the name in lowercase words with a random suffix (`maple-court-3f9a1c2e`), unique across Livery, and never shown. v3 gives it three jobs. An Account key names its Workspace by ID or slug (`?workspace=`, `POST /v1/send`'s `workspace`, ADR 0055); built-in sending sends from `<slug>@<Livery's sending domain>` until the Workspace verifies a domain of its own (ADR 0059); and developers copy it from the editor. A random suffix is noise in all three. So a new Workspace's slug is its name in words, `maple-court`: letters and digits, accents dropped, everything else a single hyphen, at most 40 characters (`workspace` when nothing is left). When the Account already has that slug it takes the first free `-2`, `-3`, and so on. The database's unique constraint is now `(account_id, slug)`; creates in one Account already take turns under the plan check's advisory lock (ADR 0054), so two can't pick the same slug.

A Manager changes it with `PATCH /v1/workspace { slug }` (which still takes `name`), and `/v1/me` answers `workspaceSlug`. A slug is lowercase words joined by single hyphens, at most 48 characters, and never shaped like a UUID, so an Account key's `workspace` can't mean two Workspaces. A slug another Workspace of the Account has answers 409 `slug_taken`. The editor shows it as "Workspace ID for developers" on Settings › Details when developer details are on, where it can be changed, and beside each Workspace on Account › Keys.

Workspaces made before keep their suffixed slugs: an app may already name them by it.

## Considered options

- **Unique across Livery**, with `-2` for a name another Account took. A second business called Maple Court would get `maple-court-2` for no reason it can see, and the slug's only reader that spans Accounts is built-in sending's From address (below).
- **Strip existing slugs' suffixes in the migration.** It would break any app already naming a Workspace by its old slug.
- **A separate `handle` column next to Better Auth's slug.** Two short names for one Workspace, and Better Auth never reads the slug anyway.

## Consequences

- Two Accounts' Workspaces may send built-in mail from the same `<slug>@` address. The From address isn't how Livery tells them apart: the display name and reply-to are each Workspace's Brand, the Sent log and SES's bounce and complaint notifications are matched by message ID, and the daily cap and pause count per Account. A Workspace that wants an address of its own verifies a Sending domain.
- Changing a slug breaks an app that names the Workspace by it: the editor says so beside the field.
- Better Auth's organization schema still declares the slug unique; Livery never asks Better Auth to look a Workspace up by it.
