# The audit log records the level, the body, and a draft's value before and after

ADR 0011's audit row named who wrote and which path, which isn't enough to review what an agent changed (spec #1, story 71): the path drops the query string, so a Tenant's footer and the Workspace's look the same, and no value is kept. Each row now also has:

- **`level`**: the Group or Tenant a per-level write targeted, from the route's validated query (`{}` is the Workspace, null for routes with no query). Every write route that takes a query takes `LevelQuery`, so the middleware reads it without knowing the route.
- **`change`**: for a draft write (a Theme field, a Slot in one locale, the Layout), that level's own value before and after; null on either side means no override there. The route reports it with `recordChange(c, before, after)` (`apps/api/src/audit.ts`), read in the same transaction as the write, so the pair is exact. A clear is `after: null`.
- **`body`**: for every other write, the validated JSON body (unknown fields already stripped by the contract), minus `data` (a test send's payload), `sample` (a Template's sample payload) and any `password`, `secret` or `token` field. Null when `change` is set, since it would repeat `after`.

Responses are never recorded, so a new or rotated key's secret never reaches the log. Preview and checks stay unrecorded (they store nothing), as do SDK alert batches. `GET /v1/audit?by=agent|person` filters to writes made with a CLI key or signed in, and the editor's Audit log page (Admins and Owners) reads it. (Amended by ADR 0072: each entry also carries its sentence, which the API writes in a Manager's words.)

(Superseded in part by ADR 0069: with no levels there is no `level` to record. `change` and `body` stay as described.)

## Considered options

- **Record the raw query string and body.** No route code at all, but no before value, and the body of a test send would carry the payload the spec says Livery never keeps.
- **A per-route audit description** (each route writes its own row inside its transaction). Exact and closes ADR 0011's "write happened, audit failed" gap, but every route would have to remember, which is what ADR 0011 chose against. Only draft routes report a change; everything else stays automatic.
- **Diff the drafts before and after each write** (`readSource` twice). Generic, but two full reads per keystroke-save.

## Consequences

- A new draft route should call `recordChange`, or its rows show the body (`{ value }`) without the value it replaced.
- A new write route with a query that isn't a level would get a meaningless `level`; give it one or teach `auditDetail` about it.
- A field named `data`, `sample`, `password`, `secret` or `token` is dropped from every recorded body; a new route with sensitive fields under other names must add them to `UNRECORDED_FIELDS`.
- Autosave writes a draft at every pause in typing, which made one entry per word. A draft write now folds into the same caller's previous entry when it is the same method on the same path and level, within 5 minutes of that entry, with nobody else's write to that field and no publish, publish request or rollback in between (`insertAuditEvent` in `apps/api/src/audit.ts`). The entry keeps its first `before`, takes the last `after`, and moves to the last save's time. So an entry is a stretch of editing, not a keystroke: the intermediate values are gone, and an entry's row changes after it is written (the table was never immutable, unlike `versions`).
- Layout autosaves store the MJML twice per row (up to 200 kB each). Fine at v1 volumes; trim old rows or store only `after` if it grows. Folding autosaves keeps the row count down.
- The log also says whose each draft is: `lastWriters` (`apps/api/src/draft-writers.ts`) maps audit rows back to draft paths, for `GET /v1/drafts` (the editor's review before Publish) and a publish request's `fromRequester`. A rollback that resets the drafts, or a rejection that discards a request's changes, ends what earlier rows explain.
- Rows from before this change have null `level`, `body` and `change`.
- A write that changes other drafts besides its own reports each with `recordImpliedWrites` (`apps/api/src/audit.ts`), and each becomes its own entry, written as the draft route that would have made it (method, path, level, before and after) by the same caller, just before the write's own entry. The only one so far is a Body design write, which removes the Element Slots no level's design uses any more (`DELETE /v1/templates/{key}/slots/{slot}/{locale}` entries), so the log shows what went and the drafts review knows who removed it.
