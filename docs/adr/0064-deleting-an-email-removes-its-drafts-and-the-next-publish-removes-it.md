# Deleting an email removes its drafts, and the next publish removes it

Emails made in the editor (`templates.source = editor`) can now be deleted from it: `DELETE /v1/templates/{key}` removes the Template and every draft of it, at every level, in one transaction (its Slots, Body designs, their Locks and its Tenant-editable flags). The Sent log, test sends and alerts keep their rows, since they're history. It answers `{ template, live }`.

Deleting doesn't publish. Like every other change it's a draft: `GET /v1/drafts` shows the email's paths as removed, and a live email stays in the published bundle, so apps keep sending it, until the next publish. That publish leaves it out whatever it publishes: a whole publish has no Template to compile, and a Selected publish (ADR 0047, an email's own Publish or the Brand's, ADR 0053) always takes a Template whose definition is gone from the drafts, as if it had been chosen. So one email's Publish can't keep another, deleted email live. A Publish request's snapshot (ADR 0022) that still has it publishes what was reviewed.

Who: anyone who drafts may delete an email nobody has published; only someone who publishes (a Manager) may delete a live one, since it stops what apps send (403). Two kinds aren't the editor's to delete: a Template pushed from code (409 `defined_in_code`, the editor says "Your developers manage this email"), and a Workspace's copy of its Account's common email (409 `common_email`), which the Account's next publish would deliver again.

## Considered options

- **Publish the removal at once.** It would need publish rights for every delete, and it would ship whatever else was drafted with it, or be a publish that ships only a removal, which nothing else is.
- **Keep the deleted email live until a publish chooses it.** Its page is gone, so nothing could choose it, and it would send forever.
- **Archive instead of delete.** A list of hidden emails nobody asked for; Versions already keep every published one, and going back to a Version (ADR 0005) brings it back.

## Consequences

- The confirmation says whether the email is live and that apps sending it get an error after the next publish.
- A developer key may delete an editor-made email as its person may; a pushed Template still can't be deleted through the API, and the CLI has no delete.
