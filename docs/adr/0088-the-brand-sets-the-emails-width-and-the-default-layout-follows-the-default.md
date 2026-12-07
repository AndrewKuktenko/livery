# The Brand sets the email's width, and a Workspace on the default Layout follows the default

Amends ADR 0081. Every email was 600 px wide, MJML's own width. Ten real marketing emails rebuilt in Livery came out narrower or wider than the originals: a 700 px newsletter squeezed into 600, a 480 px receipt stretched.

**`emailWidth` is a Theme field.** A whole number of pixels without a unit, 480 to 800, default `"600"` (`DEFAULT_THEME`, `THEME_PIXEL_FIELDS` in `packages/contract/src/theme.ts`; the API refuses anything else, on a Workspace's Theme and an Account's). It's in `THEME_FIELDS` and `ACCOUNT_THEME_FIELDS`, so it travels as `cardColor` does: the Theme and Account Theme routes, the starting Theme a new Workspace copies, and an email's publish. Brand shows it as Email width: Narrow (480), Standard (600), Wide (700), or a width of its own. An image's and a logo's own width may be as wide as the widest email (800).

**The default Layout reads it** as `<mj-body width="{{ theme.emailWidth }}px">`, which MJML makes the card's width, the width it tells Outlook, and the width its columns' media queries work from. At 600 the compiled email is the same as before, byte for byte (the golden files don't move). The canvas reads the width from the Layout (`layoutBody().width`), and the previews show the compiled email.

**A Workspace on the default Layout follows the default Layout.** ADR 0081 reads the white-card default as the default it became (`currentLayout`). That is now one rule for every default Livery has shipped:

- `PAST_DEFAULT_LAYOUTS` (`packages/contract/src/layout.ts`, beside `DEFAULT_LAYOUT`) lists them: the white card, then the card in the Brand's colour. Each compiles, with the Theme fields it read, to the same email as today's default.
- `currentLayout` reads any of them as today's default, wherever a Layout is read: compile, the canvas (`layoutBody`), the Layout route, the drafts (`readSource`) and a Version's recorded source (`readVersion`; a Version is never rewritten, ADR 0005). The live Layout and the draft Layout are then the same text whichever past default each is stored as, so nothing waits, a publish's diff doesn't name the Layout, and a rollback to such a Version compiles with today's default.
- Nothing is migrated: a stored past default stays as it is. ADR 0081's two migrations leave a Workspace on either past default, and both read the same.

The next change to the default Layout adds the one it replaces to `PAST_DEFAULT_LAYOUTS`.

## Considered options

- **A width on each design.** Every email would need it set, and a Brand's emails would drift apart; the width is the Brand's, like the card.
- **Compile sets `<mj-body width>` whatever the Layout says.** Nothing to migrate, but a custom Layout's author couldn't see or refuse it, and ADR 0081 chose Layouts that say what they do.
- **Rewrite each Version's recorded Layout.** It would leave nothing to read specially, but Versions are immutable.
- **Leave the Layout draft waiting, as ADR 0081 did.** A manager can't judge a Layout change, and publishing one email wouldn't take it along.

## Consequences

- A Workspace that published a card colour before its Layout draft (ADR 0081's "Layout change waiting") gets that colour at its next publish of anything: its live Layout is read as the one that shows it.
- Outlook on Windows draws the email at the width as given. Phones fit any width to the screen, as before.
- A custom Layout reads `{{ theme.emailWidth }}` or doesn't; one that doesn't stays 600 px, and Brand's Email width changes nothing there.
- The contract keeps the text of every past default Layout.
