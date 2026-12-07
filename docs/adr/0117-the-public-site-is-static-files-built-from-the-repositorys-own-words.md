# The public site is static files, built from the repository's own words

`liverymail.com` had no home page. Sign-in providers and email providers ask for one before they approve an app, and people and assistants looking for what Livery does found only the npm READMEs, whose links point into a private repository.

**The site is `apps/site`: a build script that writes static files, with no framework and no server.** `buildSite()` (`src/site.ts`) returns every file by its path, `src/build.ts` writes them to `dist/`, and any static host serves that directory.

- **Every piece of a page is written once and rendered twice** (`src/content.ts`): as HTML for people, and as Markdown for assistants and crawlers. Each page has a twin at the same address ending in `.md`, `llms.txt` indexes the twins and `llms-full.txt` holds them all. A page's twin can't drift from the page, because both come from the same pieces.
- **The documentation is the READMEs** (`src/docs.ts`): the SDK's, the CLI's, each send adapter's, `docs/developers.md`, `docs/render-api.md` and one section of the root README are rendered as pages (the page on connecting an assistant is written for the hosted address, in `src/pages/docs.ts`), and the quickstart quotes their code blocks by heading. Those are the blocks `apps/readme-examples` runs, so the site shows only code that is tested. Links to the repository's files become links to the site's pages, or plain words where the site has no such page; mentions of these records are dropped.
- **The plans are in one file** (`src/facts.ts`), and `test/site.test.ts` holds the agreed prices as literals, so a change of price is made in `DECISIONS.md`, `facts.ts` and the test together.
- **The tests read the built files**, the site's one seam: every page has one `h1`, a title and a description of its own and a canonical address; every link and fragment resolves; the sitemap lists exactly the pages; every twin has its page's headings; the structured data parses.
- **The one script** (`src/site.js`) repaints the home page's demo, and only the home page loads it. Everything else works without scripts, and the page is readable to a crawler that runs none.
- **A page is dated by its sources' last commit** (`updatedOn`, `src/site.ts`): the sitemap's `lastmod`, the structured data's `dateModified`, the footer's "Last updated" and the twin's first lines all say that day. A build without git, or from a shallow clone, dates nothing, because there every page would seem to have changed in the one commit it knows. So the site is built from a full clone.
- **Nothing but fonts and pictures is fetched after the page.** The stylesheet is minified into each page's head. The fonts are four small files cut from their sources for the weights and characters the site uses (`apps/site/fonts`, with how they were made beside them), held in one stylesheet named by its content and cached for good; a page waits for it, so text is in its own faces from the first paint and never changes face afterwards. The page's painting is an ordinary picture in the page's HTML, in AVIF with a WebP fallback at four widths, fetched first. Each screenshot is saved at several widths and as a closer crop for phones.
- **Livery is defined in one sentence** (`ONE_LINE`, `src/facts.ts`), used by the structured data, `llms.txt` and every twin, so an assistant asked what Livery is finds the same answer everywhere.
- **The hotels in the examples are the reference app's** (`src/livery.ts`), and each place they appear says they are an example. The site names no customers, because there are none yet.

Considered and not taken:

- **A site framework (Astro, Next).** A dozen pages of text need none of what they add, and each would bring a dependency tree to keep current under the 1-day release-age rule.
- **Serving the site from the API.** The API's host is the editor's; the site belongs on the bare domain, cached at the edge, and must stay up when the API restarts.
- **Publishing `docs/privacy-policy.md`.** It is a draft with unfilled fields that a lawyer hasn't reviewed (`DECISIONS.md` Q28). The site gets a privacy page when that is done.

The visitor-facing words (brand, client) are allowed in `apps/site` (`glossary-allowlist.txt`): the site speaks to people who haven't learned Livery's terms yet, and uses the terms for the product's own things.
