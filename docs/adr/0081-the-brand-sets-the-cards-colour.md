# The Brand sets the card's colour

Amends ADR 0049. An email is a card on a page: the page is the Theme's `backgroundColor`, and the default Layout's one section, which hosts the design, was a fixed white. A brand with a cream card on a dark slate page couldn't have it without a developer's Layout.

**`cardColor` is a Theme field.** It's in `THEME_FIELDS` and `ACCOUNT_THEME_FIELDS`, default `#ffffff` (`DEFAULT_THEME`), so it travels as every Theme field does: the Theme and Account Theme routes, the starting Theme a new Workspace copies from its Account (ADR 0063, ADR 0074), and an email's publish, which takes the Brand's changes along ("your colours"). Brand shows it as Card colour, beside Background colour and with the same control, and its sample email draws the card in it.

**The default Layout's card reads it.** Its section is `<mj-section background-color="{{ theme.cardColor }}">`, so with no card colour set the compiled email is the same as before, byte for byte (the golden files don't move). A custom Layout reads `{{ theme.cardColor }}` like any Theme field, or doesn't. The canvas reads the card from the Layout as before (`layoutBody`), so the designer, the section and common-email designers and the Saved sections dialog draw it in the Brand's card colour; with no Layout to read (an Account's section), they use `cardColor` itself.

**Blocks can bind to it.** `theme.cardColor` joins `THEME_COLOURS`, "Card" in the designer, resolved by compile (`withThemeColours`) and on the canvas like the other Brand colours, so a block can match the card, such as a button label on a filled button.

**Workspaces made before** have the white-card default Layout stored, and in their Versions. Compile reads that Layout as the default it became (`currentLayout`, in the contract, which the canvas's `layoutBody` reads through too), so their card takes the Brand's card colour from the publish that sets it, with no Layout change waiting: nobody made one, and a manager must never be asked to publish "the code around every email" because Livery was deployed. The Layout's own page and `GET /v1/layout` show the default as it is now, and storing that back unchanged stores nothing.

A first migration gave each Layout that was exactly the white-card default the new one as its draft. For a Workspace already published that was a change waiting in every Publish dialog and an MJML diff on Brand, so a second migration takes those drafts back: where the draft is exactly the new default and the newest Version's Layout exactly the white-card one, the draft is the Version's again. A Workspace never published keeps the new default, which is its starting point's. Custom Layouts and Versions are left as they are, by both.

## Considered options

- **A card colour in each design.** Every email would need it set, and a Brand change wouldn't reach them; the card is the Brand's, like the page around it.
- **A new Layout draft for every Workspace on the old default** (what the first migration did). The stored code says what's sent, but each published Workspace gets a change it didn't make, in a developer's words, on a manager's Publish. Reading the one old default as the new one costs a copy of it in the contract, kept for as long as a Version holds it.

## Consequences

- The `transparent_image` check (ADR 0050) is unchanged: the card, whatever its colour, is what dark mode darkens, so it still doesn't count as a background behind a see-through image.
- A Workspace's card stays white until someone picks a card colour, on its Brand or on its Account's Brand before the Workspace is made.
