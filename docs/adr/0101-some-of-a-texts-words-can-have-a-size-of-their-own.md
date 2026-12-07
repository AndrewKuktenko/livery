# Some of a Text's words can have a size of their own

Amends ADR 0098. A Text's size was its block's (Properties › Text size), and a heading was the only way to make some words bigger. A manager asked how to make a few words in a paragraph larger, a price or a name, without making them a heading with its margins and weight.

**A size is a mark, like a colour.** The formatting bar has a size button beside the text colour: it shows the size in effect at the caret in pixels (the words' own, a heading's or the block's), and opens a menu of Block's size, the sizes Text size names (Extra small 12 to Huge 36) and Custom…, a whole number of pixels from 8 to 72, the limits a Text's own size has (`MIN_TEXT_SIZE`, `MAX_TEXT_SIZE`). It applies to the selected words, and with nothing selected to what's typed next, as the colour does. Block's size takes it off. Its ⓘ, in Custom…, says the line grows to hold the words.

**It's stored in the one form the editor writes** (`readText`): `<span style="font-size: 28px">`, nested between the colour and underline (`<a><span style="color: …"><span style="font-size: …"><u><strong><em><s>`). A `font-size` in whole pixels within the limits on a span, a `<p>` or a heading is that mark, alone or beside a colour in one style (as the rich editor writes them, `color: #c2410c; font-size: 28px`), and is written back as its own span. Any other size (`1.5em`, `14pt`, `13.5px`, `7px`) is still lost as "styles", and the API still warns about it; the rich editor doesn't read one either, so it never shows a size it wouldn't store.

**Compile gives a sized word room** (`sizedWords`, `packages/compile/src/text-sizes.ts`). A Text's lines have a height in pixels (24 px in the default Layout), and a word bigger than that would run into the line above. Each sized span gets `line-height` of 1.25 times its size in pixels after its size, in a Text's Element Slot as it's put in the email: the line box grows to the tallest inline box on it, so a line holding a 28 px word is 35 px tall and a line of the block's words keeps 24 px. The canvas draws the same (`email-html.css`, `line-height: 1.25` on a sized span). A span that sets a line height already, or that Liquid writes part of, is left alone. The plain-text part is only the words.

## Considered options

- **A size for the paragraph (its line height made at least 1.25 times its biggest word).** One line height for every line of the paragraph, so a paragraph with one big word spaced all its lines out; and it needs the biggest size inside each paragraph found at compile.
- **`line-height: normal` on the span.** Each font and mail app picks its own "normal" (1.1 to 1.3), so the canvas and the email would differ.
- **A unitless 1.25 in the email too.** The same in browsers, but Outlook for Windows reads line heights best in pixels.
- **One span with the colour and the size.** What the rich editor writes; but each mark is a span of its own in the stored form, so a colour or a size can change on some of the words without the other being written again.
- **Named sizes only.** A replica of a real email needs its sizes exactly; Custom… keeps them under one more click, as Text size does.

## Consequences

- Gmail, Apple Mail, Yahoo and Outlook on the web size the words and grow their line. Outlook for Windows treats a CSS line height as the least a line can be unless told otherwise (`mso-line-height-rule`), which neither MJML nor Livery tells it, so its lines grow to hold big words too.
- A heading's words can have a size of their own, which wins over the heading's.
- Font, weight and letter spacing per word aren't offered: a Text's font and spacing are its block's, and bold is the weight.
- A Text with a size of words from elsewhere in another unit opens with "Some formatting from elsewhere couldn't be kept", as before.
