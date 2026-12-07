# A Text never shows raw HTML to a manager

Amends ADR 0043. A Text's Element Slot holds HTML with Liquid in it. The rich editor used to open it only when what Tiptap would write back looked the same in an email as what was stored; anything else (a coloured span inside a link with a `<u>` inside that, a size, a `<div>`) fell back to a textarea of HTML with "It has styles the rich editor can't keep". A manager met that in emails rebuilt from real ones, and the products rules say a manager never sees HTML.

**One rule, `readText` (`packages/contract/src/text-content.ts`), says what the editor can show**, and both the editor and the API ask it. It reads any HTML, with no DOM, into what the editor holds (paragraphs, `h1`–`h3`, lists, line breaks, links, bold, italic, underline, strikethrough, one colour, an alignment, variables) and writes that back in the one form the editor writes (`kept`), naming what it had to leave out (`lost`: Liquid tags, a picture, a table, other styles, other formatting). Reading `kept` again gives `kept`, letter for letter.

**The editor's form.** Marks nest in one order, outermost first: link, colour, underline, bold, italic, strikethrough (`<a href><span style="color: #363636"><u><strong><em><s>`). Bold is `<strong>`, italic `<em>`, struck `<s>`. A colour is `<span style="color: …">`, hex in six small digits (`#fff` and `rgb(255, 255, 255)` are `#ffffff`, since a browser hands hex back as `rgb()`). A colour, weight, style or decoration written as a style on a span, a `<font color>` or a block is that mark. An alignment is `style="text-align: center"` on a `<p>` or heading. A list item of one plain paragraph is its words (`<li>One</li>`); `&nbsp;` stays `&nbsp;`, `<br>` is `<br>`, and spaces that don't show go. A value with no block at all (`Hi {{ name }}`) stays one.

**The editor stores only that form.** It opens `kept` and every edit is written through `readText`, so typing a letter and deleting it stores what was there, and a text written by the editor opens and saves unchanged.

**What can't be kept is said, not shown.** With developer details off, a Text with something lost opens as rich text all the same, with "Some formatting from elsewhere couldn't be kept" under it and what it was in an ⓘ ("text sizes, fonts or spacing", "a picture"). Until the text is edited nothing is stored. "Keep the original" stores the text as it was opened and shows it as the email does, not edited, with "Edit here" to edit it after all. With developer details on, such a text opens in the HTML view as before.

**The API warns, never refuses.** Writing a Text's Element Slot (`PUT /v1/templates/{key}/slots/{slot}/{locale}`, and MCP's `set_slot` over it) with something lost stores it as written and answers with `warnings: [{ code: "text_not_editable", message }]`, the message naming what the editor can't show and what it can. A value with nothing lost has no `warnings`.

## Considered options

- **Keep Tiptap's round trip as the test.** It needs a DOM, so the API couldn't ask it, and it judged by canonical HTML, so `<a><span><u>` and `<u><a>` (the same in an email) differed from what Tiptap wrote.
- **Refuse what the editor can't show.** Scripts and developers write HTML on purpose; it is sent as written, so a warning is enough.
- **Teach the editor sizes and fonts.** More controls for one-off pixel tweaks; a Text's own size, font and line height are its block's settings.

## Consequences

- A text's first edit in the editor may rewrite how it's stored (`<b>` as `<strong>`, `<u><a>` as `<a><u>`) while it shows the same.
- A `<div>` around paragraphs is dropped without a word; words right in a `<div>`, `h4`–`h6`, a `<blockquote>` become paragraphs, said as "other formatting".
- Spaces typed one after another are stored as typed: all but the last of a run as `&nbsp;`, so the gap the editor shows is the one the email shows (a run of ordinary spaces in HTML shows as one).
