# The Brand sets the link style

Amends ADR 0049. A Text's links were always the Brand's Primary colour and underlined: the default Layout's head says `a { color: {{ theme.primaryColor }} }`, and mail apps underline links. Emails rebuilt from real ones had grey, ununderlined footer links and coloured links in body text, which took a coloured span inside every link, and had no way to drop the underline.

**Two Theme fields, Brand › Links.** `linkColor` is the colour of a Text's links; empty (the default) means the Primary, and the field shows the Primary as "your Primary colour" until one is picked. `linkUnderline` is `on` (the default) or `off`; the Brand page shows it as one switch, "Underline links". Any other value is refused.

**A Text's own underline.** `TextElement.style.linkUnderline` (a boolean, absent for the Brand's) is "Links" under the Text's Advanced: Brand's / No underline / Underline. It is rare, so it takes no room in what Properties shows first. There is no colour per Text: a link whose words have a colour of their own already is that colour (`packages/compile/src/links.ts`).

**Compile writes it inline, on Text links only** (`packages/compile/src/link-style.ts`): each `<a>` of a Text's Element Slot gets `color:<linkColor>` when the Brand sets one and the link has no colour of its own, and `text-decoration:none` when the Text, else the Brand, says no underline, after the colour `colouredLinks` gave it and before its own style. A Button, an `html` Element and a classic Layout's `body` Slot are untouched. With neither field set and no Text choosing, nothing is written, so existing emails are the same byte for byte and the golden files don't move.

**The canvas draws the same**: a Text's `--email-link` is the link colour, else the Primary, and `--email-link-decoration` is `none` where links aren't underlined (`linkLook` in the designer's context.ts, email-html.css), words coloured inside a link included.

**A link to a detail is styled too** (2026-11-12). A link whose address holds Liquid (`href="{{ unsubscribeUrl }}"`) was left as written, so it showed in the Primary colour beside grey links. Now only a tag whose Liquid writes part of the tag itself, an attribute or its style, stays as written (`liquidShapesTag`, links.ts). Liquid inside another attribute's value can't change the tag.

## Considered options

- **Change the default Layout's head style.** Every Workspace's email would change, `PAST_DEFAULT_LAYOUTS` would grow, and Gmail's apps drop head styles anyway.
- **A link colour per Text.** Colouring the link's words does it already, and the owner asked for few controls.
- **Underline as a Theme field of `true`/`false`.** Theme values are strings; `on`/`off` reads the same as the switch.

## Consequences

- With `linkUnderline` off, words a person underlined inside a link (`<u>`) are still underlined: that was asked for.
- The embedded editor's Brand list shows `linkUnderline` as a text field that takes `on` or `off`.
