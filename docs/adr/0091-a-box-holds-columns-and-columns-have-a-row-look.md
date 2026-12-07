# A Box holds Columns, and Columns have a row look

Amends ADR 0042, which refused columns in a section ("email can't nest sections"). Two things real emails do couldn't be built: a framed table (a bordered, rounded box with rows of label and amount), and a row of columns on one background with rounded corners (an offer strip). A columns Element's `backgroundColor` fills each column on its own, and MJML's columns are as tall as their content, so a shorter column left a notch.

**A section Element holds columns Elements.** Columns still hold neither columns nor a section, and a section no section: `nestedRowMessage` tests the nearest row around an Element. Conditionals and repeats between them count as before, so a Box holding a repeat of Columns is a table with a row for each item.

**It compiles as rows in a wrapper** (`groupRow` in `packages/compile/src/design.ts`). A section holding columns becomes an `<mj-wrapper>` with the Layout section's look (the card), its side padding the section's `margin`. Inside, each run of the section's other Elements and each columns Element is an `<mj-section>` with the section's colour; the section's top padding, top border and top corners are on the first and the bottom ones on the last, as the Layout's section splits (ADR 0042). A section holding no columns compiles as before, byte for byte.

**A columns Element has a row look**, `style.row`, shaped like a section's style: one background (a colour or an image) behind all its columns, corners, border, padding between its edge and its columns, and margin. At a design's top level, columns with a row look compile as a section holding just them. Inside a section, the section is the frame: only the row's colour and padding apply, as that row's stripe (a table's header row), and the designer shows only those. The stripe's colour runs the Box's whole width; its padding is added to the Box's own on each side, so the row's columns stay inside the Box's padding and gain the row's on top of it.

**Columns of equal height aren't offered.** MJML's columns are inline blocks, and the one table layout that would make them equal never stacks on a phone and breaks MJML's widths for images inside. The row's background does what equal heights were wanted for: one colour behind every column, so nothing is notched. The designer names the two: "Row background" and "Column background", whose ⓘ says a shorter column ends early.

## Considered options

- **The wrapper as the Box** (its colour on the `<mj-wrapper>`). Simpler, but a wrapper is as wide as the email, so the Box couldn't be inset on the card, and its corners would cut into the page, not the card.
- **Row look only by wrapping Columns in a Box.** One mechanism, but a manager selects the row and looks for its background there.
- **Refusing a row look on Columns inside a Box.** Something more to refuse on every drag; a stripe is useful and needs no rule.

## Consequences

- With a background image, a Box holding columns runs edge to edge and has no margin: the image can't span sections, so the wrapper carries it. The designer hides the margin there.
- MJML can't nest wrappers, so a Box holding columns, and columns with a row look, need the Layout's body section directly in `<mj-body>` (publish refuses otherwise, `design`), as a Box with a margin and a background image already did.
- Outlook on Windows draws the corners square and ignores media queries, as for every section and column (ADR 0042).
- `MAX_DEPTH` is unchanged (4): a Box, a repeat, Columns and the blocks in a column use all of it.
