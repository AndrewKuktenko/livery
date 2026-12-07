# Brand from your website is removed

Supersedes ADR 0061. "Get it from your website" read one page of a site and proposed a logo, colours and a font. In use it mostly fetched the wrong logo (a partner's, a social icon, a hero photo, a favicon too small to show), and keeping its guesses right as sites change was hard to maintain. A manager adding their brand gets more from two obvious steps than from a guess they then have to check and correct.

So a manager uploads their logo and picks their colours and font, on Brand or where the designer first asks for them (the inline asks of spec #50, story 4). Getting started's "Add your logo" step has one action, Upload logo, which opens Brand.

## What went

- `POST /v1/theme/from-website`, the Theme proposal it answered (`packages/contract/src/theme-proposal.ts`), and `apps/api/src/website-theme.ts`, which read the page.
- `LIVERY_DEV_LOOPBACK_WEBSITES`, which let the dev API read the e2e suite's fixture site on 127.0.0.1.
- `storeImageBytes`, which stored a fetched logo as an upload; uploads store through `storeImage` as before.
- In the editor: the "Get it from your website" card on Brand, the button on Getting started, and "Or get it from your website" under the designer's logo ask.

## What stays

- `fetchPublic` (ADR 0058), for the link checks and preview screenshots.
- The audit log's sentence for `POST /theme/from-website`, so entries written before the removal still read in a manager's words.
- A Workspace's Website detail (ADR 0056), which Slots read as `workspace.website`.
