# A Box with rounded corners clips what it holds

Amends ADR 0090 and ADR 0091. A Box with rounded corners rounded only its own background. A full-width Button or an Image with a colour of its own at the Box's top or bottom edge drew square corners over the Box's round ones, in the email and on the canvas.

**In the email** (`clippedBoxes`, `packages/compile/src/design.ts`), a Box with corners and no columns puts its corners on its `<mj-column>`. MJML rounds the column's table and lets whatever is inside draw over the corners. Compile marks that column (`css-class="livery-clip-<radius>"`). In MJML's HTML, the column's `<div>` takes the same `border-radius` and `overflow:hidden`, and the mark goes. Apple Mail, iOS Mail, Gmail, Outlook.com and Yahoo clip to the corners. Classic Outlook for Windows draws no rounded corners at all, so it shows the Box and what it holds square, as before. A Box holding columns and a row look already split into `<mj-section>`s with corners, and MJML gives those `overflow:hidden` itself.

**On the canvas** (`BoxCorners`, `apps/editor/src/designer/tree.tsx`), a Box can't clip its contents with `overflow` or `clip-path`. Its blocks' tools, "Add here" and formatting bar sit over the Box's edges and would be cut off. Instead, over each corner, the canvas paints what lies outside the Box's curve in the colour behind the Box: the card's, or the page's for a Box outside the card. It also paints the Box's border curve over anything that reaches it. The designer's marks lie over these.

**The corners' ⓘ** in Properties says what rounding does and that classic Outlook for Windows shows the corners square. That used to be a note under the field.

## Considered options

- **Round the first and last block's own corners.** That depends on the Box's padding and the block's padding, and a block close to the corner but not touching it would be rounded by the wrong amount.
- **`overflow:hidden` on the column's table cell.** It works in Chrome and Apple Mail. But MJML writes the corners on the column's table, not on a cell, when the Box has no padding, and `overflow` on a table is undefined.

## Consequences

- Emails with no rounded Box compile byte for byte as before. Those with one (three Starters, the section golden) differ only in that `<div>`, and they render the same except for the anti-aliasing of the Box's corners.
