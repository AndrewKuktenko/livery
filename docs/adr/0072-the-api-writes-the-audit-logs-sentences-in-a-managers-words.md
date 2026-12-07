# The API writes the audit log's sentences, in a Manager's words

Amends ADR 0025. The mid-point review of spec #50 found the audit log talking to developers: "Pushed Template booking.confirmed", "Edited welcome: el_intro.text Slot", "Created CLI key". The editor made those sentences from each entry's method and path, so it could only name what the path held: keys, Slot names and element IDs.

**Each entry carries its sentence (`summary` on `GET /v1/audit`), written by the API** (`apps/api/src/audit-summary.ts`) when it lists the log. The API knows what the editor can't from a path: an email's name, and whether a push made the email. So the log reads "Created the email Welcome", "Changed Welcome's subject", "Changed Welcome's text", "Published Welcome", "Made a send key, production". An email is named as it is now; one that was deleted keeps the last name the log saw it given. A push is "Created the email" when the log has no earlier push of that key, or none since it was deleted, and otherwise "Changed X's personal details". No sentence names a path, an element ID, a Slot, a Template, a CLI key or an agent. A write with no rule says "Changed something in this workspace".

**What the entry records doesn't change.** The method, path, body and before and after are kept as ADR 0025 says. The editor shows a text's before and after as its words, a colour as a swatch and an image as the image. A design's JSON, the Layout's code and the request itself show only with developer details on.

## Considered options

- **Keep the sentences in the editor and fetch the email names there.** It would need every email's name and the log's push history in the browser, and the MCP and the API's other readers would still get only paths.
- **Store the sentence when the write is recorded.** A rename wouldn't reach older entries, and entries recorded before this change would have no sentence.

## Consequences

- Seam 1 tests the sentences (`apps/api/test/audit-log.test.ts`).
- Listing the log runs two more small queries: the names of the emails it mentions, and the earlier pushes of the emails it shows a push of.
- An email that was in the Workspace before the audit log recorded it (made when the Workspace was) shows its first push as "Created the email".
- The publish checks' messages don't move to the API this way. They're written for developers as much as for Managers (the CLI, the MCP tools and a refused `POST /v1/publish` show them as they are, naming the Slot or Element), so the editor still says them in a Manager's words (`inWords` in `apps/editor/src/pages/check-list.tsx`) and keeps the exact message as the tooltip, with developer details on.
