# A band at the card's top or bottom reaches its edge

Amends ADR 0090 and ADR 0042. A Box with a colour at the start of a design (a header band) and one at the end (a footer band) showed a strip of the card colour above the first and below the last: Gmail and MailDev, 2026-11-14, at 700px and 390px. The default Layout's card section has the Brand's `cardPadding` (20px) above and below, and when a design splits that section (`placeDesign`, `packages/compile/src/design.ts`) the first piece keeps the top padding and the last the bottom (`splitSection`). A Box without a picture draws its colour on its column, inside that padding, so the band stopped 20px short of the card's edge. At the sides it already reached the edge: the card has no side padding. Branded emails run a header band flush to the card's top and a footer band flush to its bottom.

**A band starting or ending the card reaches the card's edge there.** A band (`isBand`, `packages/contract/src/body-design.ts`) is a Box on the card, or columns with a row look, that has a background colour, no margin and no background image. When it is the first piece of a card, compile writes it with no top padding; the last, with no bottom padding. The card's border and corners stay on it, as on any first or last piece, and MJML's `overflow:hidden` on a rounded section clips the band to the card's corners. "A card" is each card ADR 0090 makes, so a band next to a Box outside the card reaches the edge the card has there too. The canvas draws the same: the card has no padding on that side, a card edge next to a Box outside the card has no height, and the card's rounded corners are painted over the band (`BandCorners`).

It applies only where the band reaches the card's sides, a Layout section with no side padding (the default Layout's), so in a custom Layout with side padding a band is inset on all four sides as before. A Box with a margin is a box inset in the card and keeps the card's padding; a Box with a picture already covers that padding (its image is on the section) and is unchanged; a Box with no colour shows no edge. A band inside a conditional or a repeat at the start or end isn't moved: it might not show, and the card's edge must not depend on it.

No setting: the rule follows from what a band is. Anything wanting the white space back puts a Spacer above the band, or gives the Box a margin.

## Considered options

- **Set the Brand's card padding to 0.** Every block not in a band then touches the card's edge, and each email's first and last Text needs its own padding.
- **A Box setting, "Reach the card's edge".** The answer is always yes for a full-width coloured band, and it would be one more control to find.
- **Move the card's padding into the first and last blocks.** It changes every email; the golden files and every Starter would move.

## Consequences

- An email whose design starts or ends with a coloured Box loses the 20px (the Brand's card padding) of card colour above or below it at its next publish. No Starter or golden file does.
- Outlook on Windows draws the card's corners square, the band's with them.
