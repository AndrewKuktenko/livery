# The dashboard's serif

`source-serif-4-display.woff2` is the site's file, byte for byte (`apps/site/fonts/`, where its
README gives the commands that made it): Source Serif 4 from `@fontsource-variable/source-serif-4`
5.3.1, pinned at weight 420 and optical size 60, the display cut the user approved for headings.
Fontsource's static 400 is the small-text cut and looks heavy as a title, so it isn't used.

It holds `U+0020-007E, U+00A0-00FF, U+2010-2027, U+2030-203A, U+20AC, U+2190-2193, U+2212,
U+2713`. A page title with a character outside that (an email named in another script) shows that
character in the fallback serif. SIL Open Font License 1.1.

The sans and the mono are the same faces as the site's, from their Fontsource packages' full latin
files (the site cuts them down further), since the dashboard shows what people type.
