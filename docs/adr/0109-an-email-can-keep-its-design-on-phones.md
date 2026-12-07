# An email can keep its design on phones, and the card margin goes all round

ADR 0104 shrinks every designed email on phones, with nothing to set: text over 24px to two thirds, side padding over 24px to 24px. A rebuild of a real email (Tavalo's "Mail Box Full", 2026-11-14) had to look the same on a phone as on a computer, as its original does: 40px of space beside its words, 55px inside its contact box, a 35px header. Under the rule it couldn't. The original also shows 20px of its page beside the card on a phone, and the Brand's card margin was only above and below the card.

**Each Body design says what it is on phones** (`phones`, `packages/contract/src/body-design.ts`): `fit` (the default, and every design that says nothing) is ADR 0104's rule; `keep` keeps every size and space as designed. A Text's own phone size (`phoneFontSize`) still applies in either, since someone chose it. Compile marks a kept design's tags only for those (`phoneMjml` and `phoneWords` with `keep`), so a kept email with no own phone size has no phone style at all. The canvas's Mobile view draws the same. In the editor it's "On phones" in Properties with no block selected: Fit to the screen (default) or Keep the design. The MCP's `set_design` takes `phones`, and keeps what the email has when it's left out, as it keeps a block's words; `get_design` returns it.

**The Brand's card margin is the space around the card.** Above and below it as before, and beside it on any screen narrower than the card and that space (`emailWidth + 2 × cardMargin`): the default Layout gives its card section the class `lv-card` and a style that sets that class's side margin under that width. Every piece of a card split by a Box outside it carries the class; a Box outside the card doesn't, and stays on the page edge to edge. The Brand calls it "Space around the card".

With a margin of 0 the Layout writes neither, so the email is byte for byte as before. The default Layout before this one joins `PAST_DEFAULT_LAYOUTS`, so a Workspace that stored it follows this one with no Layout change waiting.

## Considered options

- **Per-block phone controls** (padding and size on each block): ADR 0104 turned these down, and still: one choice per email covers a rebuild that must match its original, and most emails want the rule.
- **The choice on the Brand**: every email of a Workspace would change together, when only some emails are rebuilds of originals.
- **A separate Brand field for the space beside the card on phones**: more precise, but another setting. The original email's own frame is the same space all round.
- **Phone CSS for the side margin** (under 480px only): a screen between 480px and the card's width plus its margin would still show the card edge to edge.

## Consequences

- Emails with a card margin show it beside the card on phones from their next publish: their cards are narrower there by twice the margin.
- A kept email can be wider than a small phone's screen where its own content is (a 600px picture); that's what the person chose.
