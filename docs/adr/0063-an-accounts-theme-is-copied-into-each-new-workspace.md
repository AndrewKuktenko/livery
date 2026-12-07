# An Account's Theme is copied into each new Workspace

Spec #50's Account brand: an Account's Owners and Admins set a logo, colours, font and sender once, and every Workspace they make afterwards starts with them. It's stored as `account_theme_fields` (one row per field the Account sets, under `accountIsolation`) and edited through `/v1/accounts/{accountId}/theme/{field}` (`GET` the fields, `PUT { value }`, `DELETE`), with a logo uploaded through `POST /v1/accounts/{accountId}/images`, stored as a Workspace's uploads are (ADR 0020) under the Account's ID. Only the Brand's fields are taken: `logoUrl`, the three colours, `fontFamily`, `senderName`, `senderAddress` and `replyTo`. The header image and footer are Elements of each design now (ADR 0049), and the time zone is a Workspace setting. The Account permission is `manageTheme`, which Owners and Admins both have.

`createWorkspace` (workspaces.ts) copies the fields into the new Workspace's Theme as its own Workspace-level drafts, after the default Layout, so they go live with its first publish like anything else it drafts. (Amended by ADR 0070: they go live when the Brand is published from its page; an email's publish never takes them along. Amended again by ADR 0074: they are also the Workspace's starting Theme, `workspaces.starting_theme`, so they count as live from the start, and the Workspace's first email and the common emails sent out to it show them.) Every path that makes a Workspace goes through it: New workspace in the Account area, and the platform API's `POST /v1/workspaces` (#67). Signing up makes the Account and its first Workspace together, when the Account's Theme is still empty.

It's a copy. Changing the Account's Theme never changes a Workspace that exists, and a Workspace changes its own Brand freely. The editor's Account › Brand is the Workspace's Brand form, with the Account's values and none of the levels.

## Considered options

- **A level above the Workspace**, which Workspaces inherit from, as Groups do. Every Workspace would change when the Account's did, which the spec's "copied into new Workspaces" doesn't want, and #68 is removing levels, not adding one.
- **One JSON column on `accounts`.** Each field saves on its own, as the Workspace's Brand does; rows make that an upsert, not a read-modify-write of a document.
- **Copy at the Workspace's first publish.** A new Workspace's Brand page would show the defaults until then.

## Consequences

- A common email (ADR 0060) still shows each Workspace's own Brand: the Account's Theme is where a Workspace's starts, not what common emails bind to.
- Uploaded Account logos live under the Account's ID in the image store, and the URL is what's copied, so every Workspace made from it shows the same image.
