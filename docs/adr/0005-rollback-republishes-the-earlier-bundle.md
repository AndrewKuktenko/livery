# Rollback republishes the earlier bundle as a new Version and leaves drafts alone

Rolling back to Version N inserts Version M (the next number) with `rollbackTo: N`. M's bundle is N's stored bundle with only its `version` field set to M, so recipients get exactly what N sent, without recompiling (which could fail or differ once the Layout, defaults or checks have changed). Because the `version` field changes, M's bundle has its own content hash, so the manifest's ETag changes: an SDK holding the previous ETag gets a 200 on its next poll, and every render reports M, the Version actually published at send time. M copies N's draft snapshot (`source`) and check results; its diff is taken against the Version it replaced.

Rollback changes only the published state. Drafts are not reset to N's values, because that would silently discard edits other operators have in progress. The next publish therefore ships the current drafts again, and its diff shows the rolled-back edit as a change, so it is visible before it goes out.

Each Version stores its drafts as a flat map of draft path → value (`layout`, `theme/{field}`, `templates/{key}`, `templates/{key}/slots/{slot}/{locale}`). Diffs compare these maps, so new draft kinds (Group and Tenant levels, Locks) only need new paths in `readSource`, not a new diff format.

Versions are immutable at the database level: the app role has no UPDATE, DELETE or TRUNCATE on `versions`, and the API has no route that changes or deletes one.

## Consequences

- Rolling back can also reset the drafts, by choice: `POST /v1/versions/{n}/rollback` with `{ "resetDrafts": true }` sets every Theme field, Slot, the Layout and their Locks back to N's values at the levels that still exist (`apps/api/src/draft-reset.ts`), in the same transaction. Groups, Tenants and Template definitions stay as they are. The editor offers it as "Also reset drafts to Version N", on by default, because an operator rolling back in an incident means "make the bad change go away", and the next Publish would otherwise bring it back. The audit row records the option in its body. Leaving it off keeps the behaviour above.
- Rolling back to the Version that is already published returns 409 `already_published` rather than creating an identical Version.
- `rollbackTo` names the Version the operator chose, even if that Version was itself a rollback.
