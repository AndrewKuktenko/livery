# The Brand frames the card, and a Box can sit outside it

Amends ADR 0081 and ADR 0042. The card was a square, borderless rectangle from the very top of the email to its end, with 20 px of padding above its first block and below its last, and everything in an email was on it. Real emails round the card, outline it, float it on the page, run a picture flush to its top, and put a line under it (an unsubscribe link) or a header above it on the page itself.

**The card's frame is five Theme fields**, travelling as `cardColor` does (ADR 0081, ADR 0088): `cardRadius` (0 to 40 px, default 0), `cardBorderWidth` (0 to 8, default 0) and `cardBorderColor` (a colour emails can use, as every Theme colour is, `THEME_COLOUR_FIELDS`; default `#e5e7eb`), `cardPadding` (above its first block and below its last, 0 to 80, default 20) and `cardMargin` (the page shown above and below the card, 0 to 80, default 0). Whole pixels without a unit (`THEME_PIXEL_FIELDS`). The default Layout's card section reads them: `padding`, and `border-radius` and `border` only when set, and a spacer section above and below the card for the margin. With none set the compiled email is the same as before (the golden files don't move). Brand shows them beside Card colour: Card corners, Card border, Padding inside the card (top and bottom), Space above and below the card.

**A Box can be outside the card.** `outside: true` on a section Element at a design's top level puts it on the page (the Theme's `backgroundColor`): compile ends the card above it, with its bottom edge (padding, border, corners), writes the Box as a section with none of the Layout section's look, and starts the card again below it with its top edge. So a Box at the end is a line under the card, one at the start a header above it, and one in the middle makes two cards. A design may have several. The Box keeps its own colour, picture, corners, border, padding and margin, and holds what any Box holds. The contract refuses `outside` on a section inside another Element. In the designer it's the Box's "Outside the card" switch, shown for a top-level Box.

The canvas reads the card's frame from the Layout (`layoutBody`: `border`, `width`, `margin` beside the colour, corners and padding of before), and draws a Box outside the card on the page.

## Considered options

- **A setting on any block.** A Text or an Image isn't a row of its own in the email; a Box is. Any block goes in a Box.
- **Only as the first or last blocks.** That is the common use, but it makes a rule to explain and to enforce on every drag (what happens to a footer when a block is dropped under it?). Ending and restarting the card needs no rule, and gives emails of several cards.
- **A header and footer zone in Brand.** It would be the same in every email, which a Saved section already does (ADR 0066), and it would be a second place to build an email.

## Consequences

- Outlook on Windows draws the card's corners square and its border as set. Gmail, Apple Mail and Outlook on the web and Mac round them.
- The space above and below the card is above and below the whole email: a Box outside the card at the start sits under that space.
- Text in a Box outside the card takes the Brand's text colour, chosen for the card: on a dark page, give it a colour.
- The `transparent_image` check (ADR 0050) is unchanged: the page, like the card, is what dark mode darkens.
- A custom Layout reads the fields or doesn't. A Box outside the card needs, as columns do, the Layout's `{{ slot.body }}` in a section with one column.
