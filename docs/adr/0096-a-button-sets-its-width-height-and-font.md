# A button sets its width, height and font

Amends ADR 0042. A Button was as wide as its label or, with `fullWidth`, its column; its height came only from Space inside, four numbers under Advanced; and its label was always in the Brand's font. Rebuilt emails need a button of a set width (a 240 px "View booking"), a taller or shorter one, and a label in another font, and a manager should get each in one click.

**Two new styles on `ButtonElement`, nothing else changes.** `width` is whole pixels, 1 to `MAX_EMAIL_WIDTH` (800), border included; `fontFamily` is the label's font, as a Text's (`typography.fontFamily`). `fullWidth: true` wins over `width`. A design without them compiles byte for byte as before, so no golden file moves.

**A width is never wider than the column.** MJML pins a button's pixels on its table and on its link, so in a narrower column (any phone) it hangs over the edge and widens the column with it. Compile marks such a button (`livery-sized`) and `sizedButtons` rewrites MJML's HTML (`packages/compile/src/design.ts`): every mail app but Outlook on Windows reads a table `width:100%;max-width:Npx` with a link that fills it (`display:block`, no pixels); Outlook on Windows reads its own table, in a conditional comment, with the pixels, and keeps them even where the column is narrower. The Width field's ⓘ says so.

**Height is the room above and below the label.** It is Space inside's top and bottom (`innerPadding`), not a new field: Compact (6 px), Regular (10 px, the default, MJML's) and Tall (16 px), or Custom, one number for both. Its sides keep their room. A height in pixels was rejected: MJML's `height` sets the cell, not the link, so the clickable area and the colour wouldn't agree in every mail app, and a fixed height with a long label clips it.

**In Properties** a Button has Width (Fits its label, the default; Full width; Custom…, which shows the pixels, at most the Brand's email width) and Height beside Alignment, replacing the Full width checkbox; Font joins Weight under Advanced, in the Label group. One more control is visible by default than before.

**The canvas draws the button as MJML sends it**: label 13 px on 120% in the Brand's font (or its own), weight 400, room 10 px by 25 px unless set, a set width as `max-width:100%`. The e2e spec `apps/editor/e2e/button-sizing.spec.ts` compares the button's box on the canvas and in the compiled email laid out at the canvas card's width, for each choice, at 1280 and 390.

## Considered options

- **A width in percent.** MJML's button can't take one honestly (its link's width is computed from pixels), and Full width covers the common case.
- **Height as its own number in pixels.** See above: padding is what every mail app draws the same.
- **Width as a CSS class in the head.** Mail apps that drop head styles would show the button at its pixels on a phone.

## Consequences

- On the canvas a button without settings is now drawn as it's sent (13 px, regular weight, 25 px at its sides) rather than the canvas's own 14 px medium.
- Outlook on Windows shows a set width at its pixels in a column narrower than that.
- Properties shows a named size, padding or corner only on an exact match; any other stored value shows as Custom… with its number (`SizeField`, `PaddingField`).
