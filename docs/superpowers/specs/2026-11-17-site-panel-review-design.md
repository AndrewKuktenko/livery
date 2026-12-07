# The site answers what the simulated buyer panel asked

## Why

A panel of 100 simulated buyers read the staging site (2026-11-17). 83 understood the product in
ten seconds, so the pitch stays. They stalled on questions the site doesn't answer: where data
lives and how it is kept apart, who is behind Livery and what happens if it stops, whether the
editor can sit in their own product, how to start a paid plan, and a few smaller gaps (Postmark,
attachments, single brands). This change answers those on the site, saying only what is true.

## Goals

- A buyer finds hosting, isolation, storage and sub-processors on one page.
- A buyer learns who builds Livery and what they keep if Livery stops.
- The site stops selling "nothing to embed" as a benefit, and says an embeddable editor is planned.
- The smaller gaps each get one honest sentence where a buyer looks for it.

## Not in this change

- Checkout, pricing by active Workspace, a tier between Team and Platform, HTML/MJML import, a
  translated editor, a status page, moving the Render server image off `ghcr.io/andrewkuktenko`.
  These are product or operations work; the site can't claim them.
- The hero, the look, the navigation bar. The hero keeps speaking to platforms, where 9 of the 13
  "would pay" answers came from.

## Would make it a failure

- Any claim the product can't back: a certification, an SLA, a date for embedding, an attachment
  field that doesn't exist.

## Approaches

1. **Answer on the site, truthfully (chosen).** Two new pages and edits to the sentences buyers
   quoted. Cheap, and it addresses most "maybe" answers without waiting for product work.
2. **Wait for the product.** Build checkout, embedding and import first, then rewrite. Fixes the
   real blockers but leaves the site silent for weeks on questions it can answer today.
3. **Copy edits only, no new pages.** Smallest, but trust and "who is behind this" were blockers
   one and two, and an FAQ line doesn't carry them.

The owner chose the first, with three decisions (2026-11-17): the About page names the founder;
the site says embedding is planned; the Security page says only what exists, with no list of
what is missing.

## What changes

### New page: `/security/` ("Security and data")

Only what exists, each fact checked against the code or `docs/runbook.md` before it is written:

- **Where it runs.** United States: the API on Fly.io in Virginia, Postgres 17 on Neon in AWS
  us-east-1, published Versions and images on Cloudflare R2, Livery's own mail through Amazon SES.
- **Workspaces kept apart.** Postgres row-level security on every table; people and keys scoped
  to one Workspace; the Audit log.
- **What Livery stores.** Email designs, Brands, people, keys as hashes, passwords as hashes,
  provider secrets encrypted. Uploaded images are public by address.
- **Recipients' data.** With the SDK or a self-hosted Render server it never reaches Livery. With
  `POST /v1/send` Livery sees the email and keeps a record of each send for 30 days.
- **Who else handles data.** Fly.io, Neon, Cloudflare, Amazon SES, Sentry (errors, with no request
  bodies, cookies, headers or IP addresses), PostHog (dashboard product events), and Google or
  GitHub when someone signs in with them.
- **Reporting a problem.** `support@liverymail.com`.

### New page: `/about/`

- Livery is built and run by its founder, Andriy Kuktenko, and says so plainly. No biography
  beyond what the owner supplies.
- Why it exists: the home page's argument, in the first person.
- **If Livery stopped:** the SDK keeps sending from the last Version it downloaded; every email
  exports as HTML; sending stays on the customer's own provider and domain; a self-hosted Render
  server keeps rendering from its disk cache.
- How to reach the founder.
- The site's Organization structured data names the founder.

### Embedding

- Home FAQ "Can the editor sit inside our own product?" becomes "Not yet": today each business
  signs in to Livery's dashboard; an editor to embed in your own product is planned, with no date;
  write to us if you need it.
- Home drops "no editor to … embed" and "nothing for you to embed" as benefits. The sentences
  keep what is true: no editor to build or maintain.
- White-label FAQ "Do my customers see Livery's name?" gains the same "planned" sentence.
- A short ADR records that the owner plans an embeddable editor again (2026-11-17), since ADR 0106
  says the opposite and the site now promises it. My call; strike it if you'd rather not.

### Pricing

- The paid-plan sentences say why there is no checkout (Livery is new, plans are switched on by
  hand) and that the reply comes from the founder. No promise about timing or payment method,
  since neither is decided. The mailto buttons stay.

### Smaller gaps (home FAQ unless noted)

- **Postmark:** the provider answer says Postmark and others connect over SMTP.
- **Attachments:** a new question. Livery's own sending carries none; render with the SDK's
  `render()` and send the HTML yourself to attach a PDF or an `.ics` file.
- **Single brands:** a new question, "We're one business, not a platform. Is Livery for us?",
  pointing at Free and Brand.
- **If Livery shuts down:** a new question, linking to About.

### Around the pages

- The footer's "Livery" column links About and Security. The navigation bar doesn't change.
- Both pages get Markdown twins, sitemap and llms.txt entries, as every page does.
- `apps/site/test/site.test.ts`: the two pages exist and are linked from the footer; the Security
  page names where data is hosted and claims no certification; the home page no longer calls
  "nothing to embed" a benefit and says embedding is planned.

## Left to the builder

Exact wording, in the site's voice (plain, no sales language); the order of sections; whether a
section uses `points` or a list.

## To confirm before launch (owner)

- The Security page describes production as `docs/runbook.md` plans it. If production moves
  (region, database host), the page changes with it.
- The founder's name as it should be printed, and any line of background to add.
