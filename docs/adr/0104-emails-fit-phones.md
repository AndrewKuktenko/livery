# Emails fit phones

An email was one design at every width. On a phone, text kept its desktop size and padding its desktop width, so headlines wrapped word by word, 50px margins ate the screen and a row of social icons wrapped. Real emails shrink these with phone CSS: REI's header links go from 20px to 12px. A rebuild of REI's coupon email (#89) matched it on desktop and fell short on phones, and nobody could fix that (issue #90).

**A rule, with nothing to set.** On screens under 480px, where columns already stack, every email built from a design gets three changes (`packages/contract/src/phone.ts`):

- **Big text:** text over 24px becomes two thirds of its size, never under 24px (30 becomes 24, 48 becomes 32, 72 becomes 48), with its line height in proportion. It covers a Text's size, words with a size of their own (ADR 0101), headings and a Button's label.
- **Side padding:** left and right padding over 24px becomes 24px, on a block, a Box (padding and margin) and a row of columns.
- **Social rows:** a row too wide for the room it has on a phone gets the most `iconPadding` that keeps its icons on one row. Its room is 375px less the row's own side padding there (MJML's 25px when unset).

Smaller sizes and padding never change, and desktop looks as it did. The rule applies to every email from its next publish; the classic `body` Layout, with no design, is untouched.

**One override.** A Text's `phoneFontSize` (8 to 72) is its size on phones. Its line height and headings follow in proportion. In the editor it is "Text size on phones" under the Text's Advanced: Automatic, named sizes, or Custom. It's for cases the rule can't guess, such as a row of header links shown at 12px. Its words with a size of their own scale with it, in proportion.

**How it's sent** (`packages/compile/src/phone.ts`):

- `phoneMjml` reads the tags in the placed design's `<mj-body>` (never the head: a class in `<mj-attributes>` would become every block's) and marks each tag a phone changes with a class that carries its phone value: `lv-p-f32` (text), `lv-p-l39` (line height), `lv-p-b24` (button label), `lv-p-pl24` and `lv-p-pr24` (a block's side padding), `lv-p-sl24` and `lv-p-sr24` (a Box's or row's), and `lv-p-i14` (each social icon's row).
- Per locale, `phoneWords` marks words with a size of their own (`lv-p-w32`) and headings (`lv-p-h24`) inside each Text's words.
- `phoneStyles` then writes one `<style>` before `</head>` with a `@media only screen and (max-width:479px)` rule for each class, once, all `!important` (MJML's styles are inline).
- An email with nothing to shrink gets no style.
- The phone CSS is a `<style>` of its own, so a mail app that refuses it keeps MJML's.
- A tag that gains phone classes keeps the `css-class` its Layout gives that kind of tag in `<mj-attributes>`, since a class of its own would hide the Layout's.

Classes, not attribute selectors: Gmail drops the latter.

**The canvas** draws the same in the Mobile view. Through `PhoneContext`, `designer/phone.ts` applies the rule's functions to the sizes and padding the canvas writes inline. A stylesheet covers words with a size of their own (`span[style*="font-size: 48px"]`): each size times a ratio, the rule's unless the Text sets `--phone-ratio`, which a Text with its own phone size does. A window as narrow as a phone's keeps the sizes set, so a size typed is the size shown. The Inbox view, a phone's, shows the sent email with its phone style.

**MCP:** `set_design`'s format describes the rule and `phoneFontSize`. Its `too_wide_for_phones` warning (ADR 0103) is gone, since the rule now fits those rows.

## Considered options

- **Per-block phone controls** (size, padding and spacing on each block): more knobs for managers and agents, when most emails need none. The rule handles padding; a Text's size is the one override.
- **A class per element** (`#el_abc`): more CSS for the same result, and Gmail drops ids.
- **Fluid sizes** (`clamp()`, `vw`): uneven support across mail apps, and no way to predict the result.
- **Only when switched on** in the Brand: existing emails would stay poor on phones until someone found the switch.

## Consequences

- Existing emails look different on phones after their next publish: only ever smaller, never under 24px for text or side padding.
- The HTML gains class attributes and, where something shrinks, a few hundred bytes of style. The golden files moved by exactly that.
- Mail apps that ignore phone CSS show the desktop sizes, as before: Gmail with a non-Google account, and some Outlook apps.
- A row inside a Box: compile shrinks the sum of their padding, while the canvas shrinks each one. They can be a few pixels apart in the Mobile view.
