# Layout Liquid runs at publish; Slot Liquid runs at send

Two kinds of Liquid meet in one email, so we split them by time. The Layout's Liquid runs once, at publish, with `theme` (resolved Theme fields) and `slot` (placeholders). Its output must be valid MJML, so Theme values such as colours are real values by the time MJML runs. Each Slot's Liquid is never seen by MJML: compile swaps it for an opaque alphanumeric token, compiles the MJML, swaps the source back, and fails the publish if any token was lost or duplicated. The SDK then runs only Slot Liquid, with the developer's data as top-level variables (`{{ firstName }}`).

The Layout can't read send-time data, and Slots can't read `theme`. That keeps tenant-written Liquid (Slots) away from compile-time logic, and it keeps MJML's minifiers away from template syntax (`research/STACK.md` §2.5). (Since ADR 0045, Slots read the rendering level's Theme and Tenant as send-time globals, and the Layout reads `tenant` at publish; the split by time stands.)

## Consequences

- Slot names are free-form per Template, but two are special: `subject` becomes the subject line, and the default Layout places `{{ slot.body }}`. A custom Layout can place other Slots by name, and a Slot it reads that a Template lacks prints nothing (since ADR 0044, unless a Shared Slot of that name fills it; the publish checks warn when nothing does). The default Layout also prints `{{ slot.subject }}` as its `<mj-title>` (compile HTML-escapes the subject's text there) and an optional `preheader` Slot as its `<mj-preview>`, which the plain text leaves out. Compile sets every `lang="und"` MJML writes to the email's locale, so a Layout only names a language when it wants a fixed one.
- Whatever the Layout's Liquid outputs is inert at send: compile neutralises any `{{` or `{%` left in the compiled Layout (ADR 0007), so Theme values can't carry send-time Liquid.
- Output is HTML-escaped by default, both in the Layout (Theme values) and in Slot bodies (recipient data). Slot copy that must emit raw HTML from data uses `| raw`. Subjects are plain text and unescaped.
