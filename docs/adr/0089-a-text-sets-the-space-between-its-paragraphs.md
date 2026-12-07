# A Text sets the space between its paragraphs

Amends ADR 0042. MJML gives every `<p>` a margin of 13 px above and below, from a style in the email's head. So a Text block always had 13 px above its first line and below its last, whatever its padding: a heading couldn't sit close to the picture above it, two Texts couldn't touch, and a list of short lines couldn't be tight.

**`paragraphSpacing` is a Text's style** (`TextElement`, 0 to 40 px). Set, the text's top-level paragraphs, headings and lists are that many pixels apart, with none above the first or below the last: the block's own padding ("Space around") is then all the space around it, so with a padding of 0 it touches its neighbours. Left out, the text is as before, byte for byte.

**Compile writes it inline** (`packages/compile/src/paragraphs.ts`): each top-level `<p>`, `<h1>`–`<h6>`, `<ul>`, `<ol>` and `<blockquote>` of the Text's Element Slot gets `margin:0 0 Npx` first in its `style` (the last one `margin:0`), in every locale, when the Slot's value is put in the compiled email. Inline, because a margin from the head's style is the one thing being replaced, and inline styles reach the mail apps that drop head styles. A tag with Liquid inside it is left alone.

**In the designer** a Text has Paragraph spacing: Standard (none set), Tight (6 px), Roomy (20 px), or its own number under More styles. The canvas draws Standard as the email has it, 13 px above and below every paragraph, the first and last included; before, the canvas hugged the text and the sent email didn't.

## Considered options

- **A class on the `<mj-text>` and a rule in the head.** MJML's own `p` rule is there, but Gmail's app for other accounts and some Android apps drop head styles, and the Layout owns the head.
- **A margin above and below every paragraph, the first and last included.** One number, but a Text could touch its neighbours only with no space between its own paragraphs.
- **Separate settings for between and around.** The block's padding is already the space around it.

## Consequences

- Standard keeps its 13 px above and below, so Standard and Tight differ at the block's edges as well as between paragraphs; the setting's ⓘ says so.
- A paragraph inside a list item keeps the mail app's margin.
- When the last paragraph is inside a Liquid `{% if %}` that doesn't hold, the one before it keeps its space below.
