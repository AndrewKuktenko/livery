# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Engineers and product leads at multi-tenant SaaS platforms (booking and hospitality, property
management, marketplaces, franchises) that send transactional email on behalf of the businesses
they serve. They evaluate Livery on liverymail.com, then hand the dashboard to each business's own
people (Managers, Editors, Viewers), who are not engineers. Agencies and single businesses are
secondary audiences.

## Product Purpose

Livery is where transactional emails (confirmations, receipts, reminders, password resets) are
designed, published and sent, white-label: each business on a platform gets a Workspace with its own
logo, colours, sender, people and emails, edits them itself, and the platform's app sends with one
API call. Success for the site: a platform engineer understands the offer in seconds and starts free.

## Positioning

Per-tenant brand and self-serve editing for transactional email, already built: Workspaces walled
off by row-level security, a block editor for non-engineers, publish checks and Versions, AI
assistants (via MCP) that draft changes a Manager approves, and sending through the platform's own
provider or rendering in its own process with the SDK. Free and open source (AGPL-3.0): the hosted
service is free within limits (5 Workspaces, 10 emails each, unlimited editors; more on request),
and anyone can self-host with no limits. No paid plans, no charge per email.

## Operating Context

Visitors arrive from search or a recommendation, read on desktop at work, and check the docs, the
API call, pricing and data handling before signing up. The site is static HTML built by
`apps/site/src/build.ts`, with a Markdown twin per page, llms.txt and a sitemap.

## Capabilities and Constraints

- Terms follow GLOSSARY.md (Account, Workspace, Brand, Version, Manager, Editor, Starter, ...).
- The free limits, the licence and the GitHub links come from `src/facts.ts`; competitors' facts
  from `src/competitors.ts` (sourced in `founder/competitors.md`); never invent figures.
- English-only editor; emails may be in any language.
- No marketing campaigns, contact lists, SMS or push.

## Brand Commitments

- Name: Livery. Mark: three bands on a dark rounded tile (#1c2330), drawn as #5b7fe8, #2bb3c4 and
  #c176d6 so they read on the tile; the brand colours they come from are #2b4fb8, #0b7d8c and
  #8a3fa0. A redrawn mark (a lighthouse's lamp) was tried and rejected on 2026-11-17: the mark
  isn't to be redrawn unasked. (User.)
- Dark is the site's default theme ("make black theme default", user, 2026-11-17); light via a
  switch kept in `localStorage` `livery.darkMode` ("off" = light). The dashboard opens light
  (user, 2026-11-16) until the user says otherwise.
- The site's look: "Morning light": one painted bay with a lighthouse across the top of the page,
  dissolving into warm paper; serif headlines; hairlines, small corners, static cards. It must not
  resemble an operating system's interface (tvOS was tried and rejected), nor the dark, glowing
  page of courier.com. No light that follows the pointer, no tilt or lift on cards. (User,
  2026-11-17.) The dashboard is to match it ("make sure dashboard match designs too"), from the
  same tokens.
- Nothing moves when a page opens, the header has no animations, and labels sit centred in their
  controls. (User, 2026-11-17.)
- Help text in tooltips beside its subject; names say what things do.

## Evidence on Hand

- Dashboard screenshots in `apps/site/public/shots/` (light and dark, several widths).
- Example Workspaces (three hotels) in `src/livery.ts`.
- No customer logos, testimonials, case studies or usage figures exist: never fabricate them.

## Product Principles

1. Show the mechanism (one call, three branded emails) rather than claim it.
2. Every business owns its emails; the platform keeps its code and provider.
3. Safety is visible: drafts, checks, approval, Versions, rollback.
4. Plain, specific language; no hype.
