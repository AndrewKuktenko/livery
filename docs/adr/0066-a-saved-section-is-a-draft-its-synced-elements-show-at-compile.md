# A Saved section is a draft, and its synced Elements show it at compile

Spec #50 ("Sections"), #58: a person saves a set of blocks as a section ("My footer"), drops it into any email, and optionally keeps it in sync, so they change their footer once.

**A section is a Workspace's draft.** `saved_sections` (`workspaceIsolation`) holds its ID (`sec_…`), name and `content`: a `SectionContent`, the Elements as a design of their own (any Elements but synced ones) and their Element Slots' text by locale, stored as the validated JSON with sorted keys. It's in the drafts as `sections/{id}`, so it diffs, publishes, and goes back with a Version like every other draft. Its name isn't in that value: renaming one publishes nothing. `/v1/sections` lists, saves, changes and deletes them; any member reads them and Editors and Managers write them, as with any draft.

**Added as a copy, it's the email's own.** Without Keep in sync, the designer puts in the section's Elements with new IDs and their text as the email's own Element Slots (`copyOfSection` in the contract). Nothing links them to the section after that.

**Synced, a design holds one Element for it.** `{ id, type: "synced", sectionId }` sits at a design's top level, once per design (the contract refuses it inside another Element, or twice). Before anything else compiles, `placeSections` (packages/compile) puts the section's Elements where it is and adds their text to the Template's Slots at the design's level, so the checks, the placement in the Layout and the plain-text part see a design like any other. A synced Element whose section isn't in what's compiled is a `design` error.

**What publishes the section's change.** A Selected publish (ADR 0047) takes a section when its ID is in `only.sections`. The section's own page publishes `{ sections: [id], templates: <every email holding it> }`, so "publishing it publishes those emails": each goes live with the change at once, with whatever else waits in it, and the dialog says so. An email's own publish takes the live section, not a newer draft of it, so it never changes the other emails holding it; but a section not live yet goes live with the first chosen email holding it (`withNewSections`), as the Brand does with a first publish. A whole-Workspace publish takes every draft, sections included.

**Who uses it** is computed, not stored: every design draft (at every level, set aside included) and the newest Version's designs holding it synced. That's the "used in N emails" the designer shows and the emails its publish takes.

**Deleting never changes an email.** Each design draft holding the section synced gets a copy of it in its place (its text as that level's own Element Slots), then the row goes. A live email keeps the section in its Version until it's published again, when its draft's copy replaces it.

**"Edit for this email only"** is the designer replacing the synced Element with a copy, as adding one without Keep in sync does. Edit section asks "Update all N emails?" first, then opens the section's page, where it's edited with the same designer.

(Amended by ADR 0079: an Account has sections of its own, which its common emails hold synced and their publish places, Locked. A Workspace's sections are still refused there synced.)

**Workspace sections only.** A common email (ADR 0060) can't hold a synced section (its design write is refused, 400): each copy lives in another Workspace, whose sections aren't this one's. Its designer offers no sections. Account sections, shared by every Workspace of an Account, would need a resolver across Workspaces at compile and an Account-level publish to fan out; nothing in this ticket needs them yet.

## Considered options

- **Copy the section's Elements into every email holding it on each change**, keeping no reference: every edit of the section would write the drafts of many emails, interleave with people editing them, and show up as changes in each.
- **Resolve synced sections when the bundle is rendered**: the bundle would need the sections, the SDK and the Render server would have to know them, and the publish checks wouldn't see what's sent.
- **Synced Elements anywhere, nested**: a section can hold a section Element or columns, which email can't nest; placing it at the top level keeps the contract's nesting rules as they are.
- **An email's publish takes the section's newest draft too**: it would change every other email holding the section without their publish, and without anyone being shown they change.

## Consequences

- `PublishSelection.sections` is optional, so publish requests and every existing caller go on as before; the Publish review groups section changes as "Saved sections".
- A section's text is checked at publish, in each email holding it, as that email's Slots are; a saved section whose HTML runs code can be saved but not published.
- "Save as template" keeps a copy of each synced section, as it is then (`withSectionCopies`), so a Starter never refers to a section, whichever Workspace makes an email from it.
