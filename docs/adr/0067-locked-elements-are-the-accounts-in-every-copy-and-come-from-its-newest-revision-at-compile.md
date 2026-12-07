# Locked Elements are the Account's in every copy, and come from its newest revision at compile

Builds on ADR 0060. Spec #50 ("Common Templates"): an Admin locks single Elements of a common email, such as the legal footer, so buildings can't change them, while everything else in the email stays theirs to change.

**A Lock is part of the common Template's content.** `CommonContent.locked` lists the Locked Elements by ID, in the draft and in each published revision, so locking is drafted and goes out with the next publish like any other change. The Admin locks and unlocks an Element from its "⋯" in the Account's designer ("Workspaces can't change this"), through `PUT` and `DELETE /v1/accounts/{id}/common-templates/{id}/locks/{elementId}`. A Lock covers the Element and everything it holds (a section's Elements, a columns Element's columns). Removing an Element from the draft's design removes its Lock; a Starter saved from a common Template takes no Locks, since the emails made from it are the Workspace's own.

**A Workspace can't change a Locked Element.** A copy's `common.locked` names the newest revision's Locked Elements. A design write at any level (`PUT` or `DELETE …/body-design`, the embedded editor's too) is refused with 409 `locked` (403 in the embedded editor) when a Locked Element is removed, changed, or moved into another list (`lockedDesignRefusal`, `apps/api/src/locked-elements.ts`). Equal means equal to the Element as the level had it before the write, or as the revision has it, so a design read before the Account's latest update still saves. The Elements around it may be added, removed and reordered. A write of a Locked Element's text, in any locale and at any level, is refused the same way. A refused write changes nothing, so it doesn't make the copy `own`. In the designer a Locked Element shows a small lock ("Locked by <Account>"), has no grip, Move or Delete, isn't editable on the canvas, and takes no blocks into it; its properties are read-only.

**Every compile takes them from the newest revision.** `withLockedElements` runs on the drafts of every publish, publish request and preview (`compileDraft` in `apps/api/src/publish.ts`, `compileDrafts` in `apps/api/src/preview.ts`): for each copy, `common` or `own`, the Locked Elements in each level's design are replaced by the revision's (put back beside their neighbours, or at the top level, where a design lost one), their en-US text is the revision's at the Workspace, and lower levels' and other locales' text for them is dropped. So a rollback or a write that bypassed the routes can't bring back an old footer. The Version's Source stays the drafts as written.

**An Admin's update reaches an own version's drafts, not its live email.** The fan-out leaves an `own` copy unpublished (ADR 0060), but writes the revision's Locked Elements and their text into its Workspace-level drafts, so "Your version" shows the Account's footer and its next publish sends it. It stays `own`.

**Per-field Locks leave the manager's editor.** The level Locks of ADR 0013 (a Theme field's, a Slot's, a design's "Who can change it") show only with developer details on, until the levels go (#68). The Lock machinery stays.

## Considered options

- **A `locked` flag on each Element in the design.** Every Element type's schema, the designer's model and every reader of designs would carry a field only common Templates use, and a Workspace's write could simply drop it.
- **Restore Locked Elements on write instead of refusing.** The write would succeed but not do what was asked, and an API caller couldn't tell.
- **Publish an own version when its Locked Elements change.** The Workspace's unpublished changes to the rest of the email would go live with them, which the person never asked for.
- **Store a resolved design in the Version's Source.** Draft status compares the drafts with the Source, so an email whose drafts held an old footer would always show changes waiting.

## Consequences

- An own version sends the Account's new Locked Elements only once it publishes again: its drafts have them, and its live email changes at its next publish.
- A Workspace sees its Locked Elements in the designer as its drafts have them; a write between the revision and the fan-out's draft write is refused unless it keeps them as they were.
- Locks are by Element ID: an Admin who replaces a Locked Element with a new one must lock the new one.
