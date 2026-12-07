# A text Element's rich editor is Tiptap, and writes the same HTML with Liquid

A text Element's text was raw HTML in a textarea, which only people who write HTML could use. The designer's Properties pane now edits it as rich text (`apps/editor/src/designer/rich-text.tsx`): paragraphs and headings 1 to 3, bold, italic, underline, strikethrough, links (https, mailto: or tel:, or Liquid such as `{{ bookingUrl }}`), bulleted and numbered lists, alignment per paragraph, text colour, line breaks (Shift+Enter) and clearing formatting, with Ctrl/Cmd+B, I, U and K. A variable is an atom (a chip) that's written back exactly as its `{{ … }}`. An "HTML" toggle shows the stored string in a textarea, as before.

The stored value doesn't change: it's the HTML-with-Liquid string compile already renders (ADR 0042), so nothing past the editor knows there's a rich editor. To keep Liquid intact through the browser's HTML parser, `liquid-html.ts` swaps every `{{ … }}` and `{% … %}` out for a placeholder before parsing, and puts each back as written: in text as a chip, in an attribute (a link's `href`) as its source. On the way out, what the browser escapes inside a Liquid output (`&amp;`, `&quot;`) is put back, since Liquid runs before any HTML parser. A value that didn't start with a block (`Hi {{ name }}`) is written without a `<p>` while it stays one paragraph, so it gets no margins it didn't have, and a list item holding one paragraph is written as `<li>…</li>`.

Opening a value never writes it: only an edit does. Before opening one in the rich editor, the designer asks whether what the editor would write back shows the same in an email (`canonicalHtml`: `<b>` is `<strong>`, attribute order, whitespace that doesn't show). If it doesn't (an `<img>` icon, a table, a style other than alignment or colour, a tag the editor doesn't know) or the value has Liquid tags (`{% if %}`), it opens in the HTML view, which says why, and stays there until the value is one the editor can keep. Paste from Word, Google Docs or a page is cut down to what the editor keeps (bold, italic, underline and strikethrough written as styles become tags; centred and right-aligned paragraphs stay; fonts, sizes, colours, classes and Office or Docs wrappers go), and the editor's schema drops the rest.

Typing reports each change as the textarea's typing did, so the designer's history (`history.ts`) merges a run of it into one undo step. Inside the editor, Ctrl+Z is the editor's own undo, as it was the textarea's.

The canvas shows the same HTML (`canvasHtml`): nothing that runs, loads other than a plain https image, takes input or navigates (a link is styled text), Liquid outputs as chips and tags as small markers, with the Element's typography and the Theme's colours. It draws the body on the Layout's body section (`layoutBody` in the contract, read from the Layout's MJML: its colour, a plain `{{ theme.<field> }}` taken from the level's Theme, its corners and padding), which the embed's body design response carries as `layoutBody` and the dashboard computes from the Layout it reads.

## Why Tiptap

Tiptap 3 (`@tiptap/core`, `react`, `pm`, `starter-kit`, `extension-text-align`, `extension-text-style`, `extensions`) on ProseMirror, all MIT. It parses HTML through a schema, so what it can't represent is dropped predictably, which is what makes the round-trip check above possible, and its output is plain tags (`<strong>`, `<a href>`, `<ul><li>`), close to what people already write in email. It works inside the embed's iframe as on the dashboard: it needs only the document it's mounted in. It costs about 420 KB minified, 130 KB gzipped, in a chunk of its own that the dashboard and the embed load the first time a text Element is selected (`lazy()` in `properties.tsx`), so no other page, and not the canvas, grows.

## Considered options

- **Lexical** (MIT, smaller core): its HTML import and export are built for its own node model and write styling as inline `<span style>`s, so a hand-written email value wouldn't round-trip, and inline atoms for variables need more custom code.
- **A contenteditable of our own**: no schema to say what's representable, and paste, lists and undo would all be ours to get right in every browser.
- **Storing the editor's JSON** instead of HTML: the compile pipeline, the SDK and every existing value would have to change, and the HTML view would need a converter both ways.

## Consequences

- A value edited in the rich editor is written in its form: `<b>` becomes `<strong>`, whitespace between blocks goes, attributes may change order. It shows the same; byte-for-byte equality holds only until the first edit.
- Values with images, tables, other inline styles or Liquid tags are edited as HTML, as before. A Tenant editor meets the same HTML view.
- Nested lists, blockquotes, code and font sizes inside the text aren't in the editor; the Element's own typography sets its size and font.
- Editing on the canvas itself isn't there yet: the canvas shows the text, and the Properties pane edits it.
