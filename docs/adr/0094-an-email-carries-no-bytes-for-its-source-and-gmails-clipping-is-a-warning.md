# An email carries no bytes for its source, and Gmail's clipping is a warning

Amends ADR 0050. A marketing email built from 115 blocks (a Costco replica: a hero, four rows of four products, three of two, a footer) compiled to 141 KB, and publishing refused it: "the email is too long". Gmail shows about 102 KB of an email's HTML and hides the rest behind "View entire message". Nothing else stops an email that size.

**Compile drops what MJML writes only for people reading its source** (`compactHtml`, `packages/compile/src/compact.ts`, after `filledImages` in `compileShell`). In the Costco email, 42 KB of 141 KB was indentation and blank lines. Compile removes them, along with the line breaks and doubled spaces inside tags and the `style=""` and `class=""` MJML leaves empty. Outlook's conditional comments hold HTML too, and they are compacted the same way. What a mail app draws stays the same:

- Space between a tag's name and its attributes is one space either way.
- A run of spaces and line breaks in text becomes one line break, which is drawn as the one space the run was drawn as.
- Space that is alone between the tags of a table's own structure (`<table>`, `<tbody>`, `<tr>`, before or after a cell) or in the `<head>` is never drawn, so it goes. Space between other tags stays as one line break, because between two things on a line it is a space people see.
- It runs on the shell before Slot values replace their tokens, so nothing anyone wrote is touched. A Layout that keeps spaces as written (`<pre>`, `white-space: pre`) is left exactly as MJML wrote it.
- Lines stay under 400 characters (plus one attribute at most), because SMTP takes lines of up to 998.

Every golden file shrank by about a third, and each renders pixel for pixel as before in Chromium at 600 and 390 px wide. So does the Costco email: 141,165 bytes before, 99,034 after.

**Over Gmail's size is a warning, not a refusal** (`GMAIL_CLIPS_AT_BYTES`, 102,000, in `packages/compile/src/checks.ts`). The `size` check says "Gmail will cut this email off: it is N KB, and Gmail shows about 102 KB of an email and hides the rest behind "View entire message". Remove some blocks or split it into two emails". The warning above 85,000 bytes stays as it was, because real payloads run longer than the sample. Gmail still shows the whole email after one tap, and every other mail app shows it whole. Nothing that sends it has a limit anywhere near: SES takes 10 MB (40 MB in v2) per message, and SMTP servers usually take 10 MB or more. A Body design is at most 200 Elements and 64 KB of JSON, and a Slot at most 20,000 characters, so an email can't come near those limits. No hard technical limit applies, so nothing is refused.

## Considered options

- **Shorter MJML output (fewer wrappers, no Outlook tables, shared CSS classes).** Each one changes how some mail app lays the email out. Outlook's tables are what make columns work there, and Gmail's apps drop head styles in some accounts. That is a rendering change, and this cut doesn't need one.
- **An HTML minifier (html-minifier-terser).** It would also rewrite attributes, quotes and conditional comments, and its whitespace rules are a browser's, not a mail app's. Ours does only what is listed above.
- **Raising the refusal to 102 KB.** The Costco email would pass after the cut, but a longer one would still be refused for something Gmail handles with one tap.

## Consequences

- Golden files moved once, for the compaction alone. Their plain-text parts didn't move.
- Tests that read MJML's spacing (`<div  style=`, two spaces) now read the compact form.
- Someone reading the compiled HTML gets long lines instead of an indented tree.
