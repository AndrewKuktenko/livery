# A Selected publish takes the chosen parts of the drafts over the published Version

Drafts are shared, and until now a Member's publish took all of them: to ship one email's fix, an operator had to publish everyone else's half-done work too, or discard it first. In the UX rounds this was the blocker every evaluator hit before publishing. `POST /v1/publish` now takes an optional body, `{ only: { templates: string[], theme: boolean, layout: boolean, levels: boolean } }`, the same parts the Publish review groups the drafts into:

- a Template's: `templates/{key}` and every path under it (Slots, Body design, their Locks), at every level;
- the Theme's: every `theme/…` path, Locks included, at every level;
- the Layout's: `layout` and its Shared Slots (`layout/slots/…`), so a footer line and the `{{ slot.x }}` that places it go together;
- the levels': the `groups/…` and `tenants/…` rows, which Groups and Tenants exist and their names.

The candidate is built the way a Scoped publish's is (ADR 0035): `selectedSource(published, drafts, only)` in `apps/api/src/publish-scope.ts` starts from the newest Version's `source` and swaps in the chosen parts' paths from the drafts, added, changed or removed. `draftFromSource()` turns it into compile's `Draft`, and `compileBundle` runs the checks (ADR 0012) on that candidate, so what's checked is what would go live: a broken draft left out doesn't block, and a chosen Template that reads a Theme field changed only in drafts renders with the live value. The result is an ordinary Version, one bundle with every level, so rollback, diffs, `no_changes` and the drafts' "changes since published" all keep working, and the parts left out still show as drafts.

Omitting `only` (or sending an empty body) publishes every draft exactly as before, through `readDraft`, so the CLI, the SDK, MCP and the golden files don't change. Before the first Version a Selected publish builds on the drafts without their Templates, so the first email published takes the Layout and the Theme with it (ADR 0053 amends this; it was 409 `not_published`). Choosing parts with no drafts is 409 `no_changes`. Who may publish doesn't change: Admins and Owners, and agents by ADR 0022's rules, which run on the candidate's bundle. The audit log records the request body, so the entry shows what was chosen.

Tenant editors' publishes (ADR 0039) don't take a selection: theirs is already a Scoped publish of one level. Publish requests (ADR 0022) do since ADR 0053, for one email at a time.

## Considered options

- **A list of draft paths** (`only: string[]`): the most precise, but a client could split what belongs together (a Body design and its Element Slots, a footer line and its place in the Layout) and publish a state the editor never showed. The parts are what the review shows and what can be checked as a whole.
- **Discard first, then publish everything** (what the review asked for before): it loses the work left out, which is the problem.
- **Recording the selection on the Version** (a column beside `scope`): the Version's diff already says what it changed, and the audit log has the selection; a column can be added when History needs to name it.

## Consequences

- A part is a draft path's first segment. A new kind of draft needs a path under one of `templates/{key}`, `theme`, `layout`, `groups` or `tenants`, or no selection can publish it (only a publish of everything).
- A Template's override at a Tenant that isn't published yet is published with the Template, but no email uses it until the Groups and Tenants part is published too.
