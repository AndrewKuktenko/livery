# An email's publish takes the Brand and details it shows along, and the first Brand always

Amends ADR 0070 and ADR 0063. The v3 final review (#79) found two ways ADR 0070's "an email publishes alone" let people down. A logo added from inside an email became a Brand draft, so "Publish Welcome" sent Welcome without it, and nothing on the email's page said why. And a Workspace made in an Account with a Brand started with that Brand as drafts, so its first email, and every common email sent out to it, went out in Livery's default look. The fix is one Publish on the email that says what else it takes.

**The email's Publish lists what goes along.** Its review shows, under "Also going live", the Brand's changes waiting (the Theme's fields, and the footer lines) and the changes to the Workspace details the email shows (`workspace.<key>` anywhere in its drafts), in a manager's words: "your logo", "your colours", "your phone". One box, ticked by default, takes them along; unticked, the email goes out with what's live, and they keep waiting on their own pages. They reach every live email that uses them, and the review says so. The selection carries them as `theme` (and `layout` for footer lines) and `detailFields`, a new optional list of detail keys beside `details`, so the details the email doesn't show stay drafts. "An email publishes alone" stays the rule for other emails' drafts: no email's publish ever takes another's.

**The first Brand always goes along.** While the Brand recipients get is the one the Workspace started with (no publish has changed its Theme: `Drafts.themePublished` is false), a publish that names an email takes the Theme's drafts along whatever the box says, and the review says "Your Brand goes live for the first time with this email". The API applies it (`withFirstTheme` in publish.ts) to a Member's publish, an Editor's or an Embed editor's request (stored with the Theme in its `only`), an Embed editor's publish, and a common email's delivery, so a Workspace's first email looks the way its Brand page and previews showed it, wherever it was published from. Only the Theme: a developer's Layout code still goes live from "Publish all changes".

**A new Workspace starts with its Account's Brand live.** `createWorkspace` copies the Account's Theme into the Workspace's drafts as before (ADR 0063), and also into `workspaces.starting_theme`. The starting point (ADR 0070) is the shell Layout with those Theme fields, so the new Workspace has nothing waiting, its first email goes out in the Account's Brand, and so does every common email delivered to it. A Workspace made before this, or in an Account with no Brand, starts with an empty `starting_theme`: Livery's default, as before.

**A publish takes only what its review showed.** `POST /v1/publish` with `only` takes `expected`, the `draftsDigest` (SHA-256 over the chosen parts' draft paths and values, in path order, computed by the same function in the editor and the API) of the drafts the review showed. When the chosen parts' drafts are different by the time it publishes (another tab or a colleague saved), it's refused with 409 `drafts_changed` and nothing goes live; the review then shows the newer changes and the next Publish takes them. The editor's review keeps showing the drafts it first read while it's open, so what it shows is what `expected` names. Without `expected` a publish works as before (the CLI, MCP and scripts).

## Considered options

- **Keep the email alone and say "Your Brand changes aren't included"** (ADR 0070's note): the review said so, and people still published without the logo; the email page has no way to publish the Brand from where they are.
- **Take every draft of the Brand and details along, always**: one less box, but a details change for another email would go live unseen, which is what ADR 0070 fixed.
- **Publish a Version when a Workspace is made**, ADR 0070's first option again: it still needs a Member who published it, and gives history an entry nobody made. A stored starting Theme is enough for the starting point.
- **An "expected Version" number in place of a digest**: a publish of email A would be refused because email B was published meanwhile, though nothing A's review showed changed.

## Consequences

- Before the first Brand publish, the email's ⋯ menu and header count the email's own changes; the review adds what goes along.
- A Brand page or Settings › Details publish is unchanged: it takes its own part, and lists every live email it changes.
- `Drafts.themePublished` compares the live Theme with the starting one, so a Workspace that publishes everything (CLI) without changing its Theme still counts as never having published it: its next email takes a Theme change along.
- An Editor's request made while the Brand was never published asks for it too, and their "Ask a Manager to publish" review shows it the same way.
