# An Account's sections are Locked in each common email's revision

Amends ADR 0066. Spec #50: "`sections` holds a Workspace- or Account-scoped design fragment", and a person saves "a set of blocks as a section… and optionally keeps it synced". ADR 0066 left sections a Workspace's own and refused synced ones in common emails, so a platform couldn't keep one legal footer in sync across its common emails.

**An Account has sections of its own.** `account_sections` (`accountIsolation`) holds each one's ID (`sec_…`), name and `content`, a `SectionContent` as a Workspace section's is. Its Owners and Admins save, change and delete them from a common email's designer, through `/v1/accounts/{id}/sections`, which answers the same `SavedSection` shape, `usedIn` naming the common emails whose drafts hold it synced. A Workspace's sections stay its own: a common email holds them only as copies (400 otherwise).

**Synced, a common email's draft holds one synced Element,** as a Workspace's email does. It isn't a draft of any Workspace, so no Workspace's compile resolves it. Instead a common email's publish puts the section's Elements in its place in the revision (`expandAccountSections`), with their en-US text, and Locks them (ADR 0067). The same runs for its preview, its Ready to send?, its Send test and a Starter saved from it. Each Element gets an ID made from the synced Element's and its own (a hash), so every publish places it under the same ID: its Lock and the Workspaces' copies keep following it across revisions.

**What a Workspace sees.** Its copy holds plain Elements, Locked: "Locked by <Account>", unchangeable, as any Locked Element. An own version gets the new revision's Elements in its drafts, as ADR 0067 does for every Locked Element.

**What a change reaches.** Changing an Account section changes what each common email holding it would publish, so each shows unpublished changes (`unpublishedChanges` compares the newest revision with the draft as it would publish); its Publish sends the change to its Workspaces. A section has no publish of its own, so `unpublishedChanges` on an Account section is always false.

**Deleting never changes an email.** Each common email's draft holding the section synced gets its Elements in its place exactly as its publish placed them, Locked, so its next publish changes nothing.

## Considered options

- **Resolve Account sections at each Workspace's compile.** Every Workspace's drafts would need its Account's sections, and a section change would reach every Workspace's next publish of any email, outside the common email's publish the Admin sees.
- **Copy the section into each common email's draft on every change.** Every edit of the section would write many drafts and show up as changes to each, as ADR 0066 found for a Workspace's.
- **Keep the synced Element in the revision and send the section with it.** Each Workspace's bundle and checks would need the section too, and a Workspace could unlink it by editing its copy.

## Consequences

- The designer offers the Account's sections in a common email, and an Account section's own page edits it for every common email holding it.
- A synced Account section is always Locked in the Workspaces. To let them change it in one email, the Admin uses "Edit for this email only", which makes it a copy they can unlock.
