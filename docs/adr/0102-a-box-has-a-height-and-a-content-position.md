# A Box has a height and a content position

Amends ADR 0042 and ADR 0091. A banner was a Box with a background picture and Spacers above and below its Text, sized by trial until the picture showed and the words looked centred: nothing a manager would find, and the words were off-centre again as soon as they changed.

**A section Element's style has `height` and `verticalAlign`.** `height` is whole pixels from 40 to 1000 (`MIN_BOX_HEIGHT`, `MAX_BOX_HEIGHT`), the Box's from its top edge to its bottom one, its padding and border included. `verticalAlign` (`top`, `middle`, `bottom`; absent, `top`) is where its Elements sit in that height. A cell's height is the least it can be, so what a Box holds grows it when it's taller: words are never cut off. A columns Element's row look is a `SectionStyle` without them (`RowStyle`), and the contract refuses them there. Left out, a Box compiles byte for byte as before (the golden files don't move).

**Compile puts the height on the cell that draws the Box** (`tallBoxes` in `packages/compile/src/design.ts`). MJML has no height for a column. The Box's column is marked with a class, and given padding of 0 when it has none (MJML draws the cell that holds the column's colour, border and padding only then) and `vertical-align` from the content position, which MJML writes on that cell. Then, in MJML's HTML, that cell gets `height` as a style and as the attribute classic Outlook reads, less the Box's padding and border above and below, which a cell's height leaves out. The class, and the one MJML derives from it for Outlook, go. A background picture is on the section around the column, which grows with it, and in Outlook on Windows MJML's VML rectangle fits its text box (`mso-fit-shape-to-text`), so the picture covers the whole height there too.

**A Box holding columns is as tall as its rows.** It compiles as rows in a wrapper (ADR 0091) whose colour is on each row: a height would show the card below the last one. The designer doesn't offer Height for such a Box, and compile and the canvas leave a height set on one alone.

**In the designer** a Box has Height: Fit content (default), or Custom… in pixels; and, with a height, Content position: Top, Middle or Bottom. Giving a height at first puts the content in the middle, as a banner has it. Both sit right under the Box's background when it has a picture or a height, else under Advanced. The Box's ⓘ says "For a banner: give the Box a picture, a height, and put the words in the middle." The canvas draws the Box at least that tall, with border-box sizing, its blocks placed by a flex column, as the email has them.

## Considered options

- **A Spacer-free banner preset.** One more block to explain; a Box already is the banner.
- **A minimum height in CSS (`min-height`).** Outlook on Windows ignores it; a table cell's `height` is already a minimum, in every mail app.
- **A height on the `<mj-section>`.** MJML doesn't take one, and the section's padding (the card's, around the Box) would count in it.
- **Equal top and bottom padding computed from the words.** Only right for the words and font it was computed for, and not in every mail app's line heights.
- **Height for a Box holding columns, on its wrapper.** The extra height would show the card, not the Box's colour.

## Consequences

- Gmail, Apple Mail, Yahoo and Outlook on the web draw the height and the content position. Classic Outlook for Windows reads the cell's `height` attribute and its `vertical-align`, so it does too; its picture comes from VML, which grows to the cell.
- A Box with a height and its content in the middle replaces the Spacers in rebuilt emails (the Tavalo replicas).
- A Text in such a Box keeps its own padding and paragraph margins: "Middle" centres the Text's box, margins and all, so a Text with Paragraph spacing Standard has 13 px above and below its words inside that.
