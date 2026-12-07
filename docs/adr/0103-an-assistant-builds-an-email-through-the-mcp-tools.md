# An assistant builds an email through the MCP tools

Amends ADR 0016 and ADR 0036. The MCP tools let an agent edit the words of an email that already existed: it couldn't create one, place its blocks, give it details or upload a picture. The owner wants a developer's assistant, through `livery mcp`, to build an email a manager then opens and edits in the editor like any other.

**Six tools build an email**, shared by `livery mcp` and the remote `/mcp` like the rest: `list_starters`, `create_email`, `set_details`, `get_design`, `set_design` and `upload_image`. Each calls the routes the editor calls; no route was added. `set_theme_field` stays one field a call, and its description now names every Theme field with its format.

**An email an assistant creates is the editor's** (`source: editor`), made as New email makes one: a manager can change its details in the Details dialog. `set_details` writes them through the rule the dialog uses (`email-details.ts`, moved from the editor to the contract), so a detail has the same schema and sample whoever set it, and keeps its key when it's renamed.

**A design carries its words inline.** The API keeps a block's words apart as Element Slots (`el_….text`); `get_design` puts them back in the blocks (a text's `text`, a button's `label`, an image's `alt`) and `set_design` takes them out again, so one call places blocks and words, with the subject and preview text too. A block without an ID gets one. The design is checked with `BodyDesign` before anything is stored, and every problem names the block (its type, ID and first words) and the setting. A text's words are stored in the form the editor writes when it can show all of them (`readText`, ADR 0098); when it can't, they're stored as written and `warnings` say so, as `set_slot` does. `set_design` also warns about a detail the email doesn't have, a text or button with no words and an HTML block, which a manager sees as code.

**A button's label can hold details**, as it always could; now the canvas and its Properties field (the one-line field the subject uses) show each as a chip with its example (`Get 15% off now`), never the Liquid. A link's Liquid still shows as written.

**Only the CLI reads a picture from an address.** `upload_image` takes an address or the bytes in base64. The CLI fetches the address on the person's own machine, without the key. The remote server takes bytes only: fetching an address an assistant names would let it reach inside Livery's own network.

**One shot (2026-11-12).** A fresh agent given only the tool descriptions rebuilt a real email (REI Outlet's coupon email) with one `set_design`, and these tripped it, so they changed:

- `set_design`'s format now says:
  - an image's `src` may be a link detail, for a picture each send chooses;
  - a Text without `paragraphSpacing` has mail apps' 13px above and below each paragraph;
  - links take the Brand's link colour, not their Text's colour;
  - `iconPadding` is on all four sides;
  - which Liquid filters shape a detail;
  - an email has no phone-only sizes.
- It warns (`too_wide_for_phones`) when a social row is wider than the 375px phone preview.
- Preview screenshots read the Workspace's own uploads from the image store (`ownImageKey`, screenshots.ts). They had shown every uploaded picture broken in development, where uploads are served from localhost, which a screenshot may not fetch.
- A link whose address holds a detail is styled like any other link (ADR 0095).
- A network's icon with a picture of its own sits on nothing, as a custom icon does.

## Considered options

- **Words in a separate `texts` map keyed by Slot name.** One more thing for the assistant to keep in step with the blocks' IDs, and IDs it would have to make up first.
- **Leave emails an assistant creates as `code`.** A manager couldn't then change their details, though the assistant isn't the developers' code.
- **A server-side fetch with private addresses refused.** DNS can answer differently on the second look; bytes are simple and the CLI covers addresses.

## Consequences

- `set_design` makes one call for the design and one per text it writes; it isn't atomic. A text refused after the design is stored comes back as `words_not_stored`, naming each.
- An assistant that leaves a block's words out of `set_design` keeps them; to empty a text it sends `""`.
