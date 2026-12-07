# Brand from your website proposes Theme values and applies nothing

(Superseded by ADR 0080: Brand from your website is removed. It mostly fetched the wrong logo and was hard to maintain; managers upload their logo and pick their colours and font.)

Spec #50's "Brand from your website" (#69): a person pastes their site's address, on Brand or as the "Add your logo" step of Getting started, and Livery proposes a logo, colours and a font. `POST /v1/theme/from-website` takes `{ url }` (https is assumed without a scheme) and answers a Theme proposal: the page's URL after redirects, the site's name, the logo images found (best first), and the Theme fields it found a hint of. It writes no draft. The editor shows the proposal as a small email in those colours with the logo, the font and each value named, with "Use these" and "Change"; only "Use these" sets fields, through `PUT /v1/theme/{field}` at the Workspace, as if each were typed on Brand. So every value lands as a draft, in the audit log, and reaches emails at the next publish, like any other Brand change.

## What it reads

One page, through `fetchPublic` (ADR 0058): http and https only, every address the name resolves to (and each redirect's) public, at most 3 redirects, 5 seconds a fetch and 2 MB a body. Only HTML (`text/html`, `application/xhtml+xml`) is read as the page, and only an `image/*` answer as a logo. Stylesheets and scripts aren't fetched: the page's own `<style>` blocks and style attributes are read. That keeps it to one page and a few images, and most sites put their brand colours and font on the page or in custom properties anyway.

- **Logo**, in this order: an `<img>` marked as the logo (`logo` in its class, id, alt or file name, or inside an element whose class or id says logo), else the schema.org `logo`, else the first image in the `<header>`; then `og:image`; then the best icon (an `apple-touch-icon` before the largest `icon`). Each is fetched and kept only if it's a PNG, JPEG or GIF of at most 1 MB (an upload's rules) and at least 48 px on one side, and stored as an upload is (ADR 0020), so the proposal's logos are permanent URLs whether or not they're used. SVG and WebP logos are left out, as uploads refuse them.
- **Primary colour**: `<meta name="theme-color">` unless it's white (many sites set their white header's), else a custom property named for the primary, brand or accent colour (`--color-primary`, `--brand`), else the background colour buttons use most, a colourful one before black or grey.
- **Text and background colours**: the `body`'s (or `html`'s and `:root`'s) `color` and `background`. Text is proposed only when it reads on the email's white card (contrast 4.5:1).
- **Font**: the `body`'s `font-family`, else the first Google Fonts family the page loads, else a `--font-…` custom property. Names are unquoted (a quote would be escaped in the Layout's attributes), and a stack without a generic family ends with Helvetica, Arial, sans-serif, which every inbox has.
- **Name**: `og:site_name`, else the title before its first separator ("Acme | Home" is Acme), else the host name.

A site with no logo an email can show still gets one: the editor offers the site's name as a text logo, drawn in the browser on a canvas (bold, in the primary colour when it reads on white, in the proposed font) as a PNG on white, and uploads it through `POST /v1/images` on "Use these". On white, so dark mode's see-through warning (ADR 0050) doesn't apply. A PNG, because email clients show no web fonts or SVG reliably.

## Considered options

- **Apply what's found at once, with Undo.** A wrong guess (a white theme-color, a partner's logo in the header) would reach the drafts and the preview before anyone looked. The spec says never silently.
- **Fetch the site's stylesheets too.** Better colours and fonts on some sites, but more fetches on someone else's server per click, and CSS bundles are often far over 2 MB. The ticket limits the fetch to HTML and images.
- **Draw the text logo on the server.** Needs a font rasterizer in the API. The browser has one, and the result is an ordinary upload.
- **A text logo as text in the email.** Every logo Element would need a text mode and every Layout a fallback; a PNG works with the logo Element as it is.

## Consequences

- Anyone who can edit drafts can make the API fetch a public page and a few images. It's bounded by the fetch limits, and it only reaches public addresses. Images fetched but not chosen stay in the image store, as an upload replaced in the field does.
- It's offered at the Workspace level only, the one level once #68 removes Groups and Tenants.
- The editor's e2e suite reads a fixture site on 127.0.0.1: the dev API counts that as public with `LIVERY_DEV_LOOPBACK_WEBSITES=on`, which the API refuses with `DATABASE_URL` set. Seam 1 tests use `apps/api/test/fixtures/sites.ts`, as the link checks do.
