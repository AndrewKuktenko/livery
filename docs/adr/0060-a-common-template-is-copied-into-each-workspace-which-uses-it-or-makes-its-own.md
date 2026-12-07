# A common Template is copied into each Workspace, which uses it or makes its own

Spec #50 ("Common Templates"): a platform such as Elevated Living designs a booking confirmation once, and each building sends it with its own logo, colours and details. A building manager may change it for their building, and must never be overwritten silently when the platform updates it.

**The Account holds the common Template.** `common_templates` (`accountIsolation`) has its key (from the name, unique in the Account), name, `draft` and `published` content (both `StarterContent`: subject, preview text, design, Element text, schema and sample), `revision` (0 before the first publish), who published it, and its targets: all Workspaces (`all_workspaces`, new ones included as they're made) or a list. The Account's Owners and Admins design it in the Account area through `/v1/accounts/{id}/common-templates`, with the same designer as an email (its saves go to the Account's routes instead of a Workspace's), and preview it as any of the Account's Workspaces would send it. Since ADR 0105 they also add, rename and remove its details there.

**Each target Workspace gets a copy.** The copy is an ordinary Template under the same key, with `common_template_id`, `common_mode` (`common` or `own`) and `common_based_on` (the revision it was made from or last kept). A copy's Workspace-level drafts are the revision's content, written by `writeCopy` (common-templates.ts) through `resetDrafts`, and published there with a Selected publish of that Template (ADR 0053). Everything else is the Workspace's: the Layout, the Theme (`theme.*` Brand bindings and the logo Element) and `workspace.*` details (ADR 0056), so one design shows each Workspace's brand without a resolver at compile. The bundle, the SDK, history, Compare and rollback see a copy as any other email.

**Publishing a revision fans out.** `POST …/publish` checks the draft compiles in a target Workspace, bumps the revision, writes a `common_template_deliveries` row (`queued`) per target Workspace and sends one pg-boss job per Workspace (`common-template-publish`, retried 3 times with backoff from 30 seconds). The worker (`common-publish.ts`) writes and publishes the copy where it's `common` or missing, as the Admin who published (their Account membership is their member ID there, ADR 0048), and leaves an `own` copy alone. A failure is recorded on the delivery (`failed`, its reason, the attempt count) for the Admin's Workspaces list, which also offers Try again. A Workspace that already has an email of its own under the key is refused for good (no retry: it can't help). The API process only sends jobs (`jobSender`); the dev API and Seam 1 run them in process (`inlineJobs`).

**The first change makes it the Workspace's own.** A draft write that changes the copy's text or design at the Workspace, or its personal details, sets `common_mode = own` in its own transaction (`markOwnVersion`, own-version.ts). The fan-out's and Use theirs' writes don't. An `own` copy whose `common_based_on` is older than the Account's revision is `updated` ("Updated by <Account>"): **Compare** renders the revision as this Workspace would send it beside its own; **Use theirs** (Managers, as it publishes) writes the revision over the drafts, sets `common` and publishes at once, and is also "Go back to <Account>'s email"; **Keep mine** sets `common_based_on` to the revision, so it no longer says updated.

**Targets change.** A Workspace ticked after the first publish is queued at once; one unticked keeps its copy as its own email (the link is cleared). Deleting a common Template does the same for every copy (`on delete set null`). Since ADR 0085 the Admin may instead remove the copies that still use the Account's email. A Workspace made later gets every published common Template that goes to all Workspaces.

**Common templates are the Account's Starters.** `account_starters` (`accountIsolation`) holds Starters that every Workspace of the Account sees in New email's gallery, beside the built-in ones and its own (`Starter.account` names the Account). Owners and Admins save one from a common Template, or from any email with "Save as template for all workspaces" (`POST /v1/starters` with `forAllWorkspaces`), and remove them in the Account area. Making an email from one copies it, as from any Starter.

**Locked Elements.** Spec #50 lets Admins lock single Elements (the legal footer): no Workspace changes them, and every copy, `own` too, sends them as the newest revision has them (ADR 0067).

## Considered options

- **Resolve `common` copies at compile from the Account's row**, with no drafts in the Workspace: every reader of drafts (preview, the drafts review, history, rollback, the SDK's bundle) would need to know about the Account's row, and the Workspace couldn't see or compare what it sends with its own tools.
- **One Version per common Template across Workspaces**: Versions, bundles and signed manifests are per Workspace (ADR 0053), and each Workspace's Theme and details are part of what it publishes.
- **Fan out inside the Admin's request**: a hundred Workspaces would hold the request for minutes, and one failing would fail them all or none. The worker retries each on its own.
- **Tracking which fields of a copy changed, and merging updates into the rest**: more than a manager can follow. A copy is the Account's or its own as a whole, and Compare shows the difference.
- **Design the common Template in a hidden Workspace of the Account**: the designer and preview would come for free, but every list of Workspaces, key, plan count and route would have to hide it.

## Consequences

- A copy published in a Workspace with nothing published yet takes that Workspace's Brand and details with it, as any first email does (ADR 0053).
- A Workspace's own Version history names the Admin for the fan-out's publishes.
- An `own` copy keeps its key and its link to the Account until the Account unticks it or deletes the common Template; a Manager can always go back with Use theirs.
- Renaming a common Template doesn't rename the copies: their names are the Workspaces' own after the first publish.
