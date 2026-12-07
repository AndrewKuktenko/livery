# The Site Answers the Buyer Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The public site answers the questions the simulated buyer panel stalled on: security and data, who is behind Livery, embedding, the paid-plan path, and four smaller gaps.

**Architecture:** Two new pages in `apps/site/src/pages/`, written with the pieces of `content.ts` and `parts.ts` as every page is, registered in `pages()` (`src/site.ts`), which gives them twins, sitemap and llms.txt entries. Copy edits to `home.ts`, `white-label.ts` and `pricing.ts`. One ADR. Tests through the site's one seam, `buildSite()`.

**Tech Stack:** TypeScript, Vitest (`pnpm vitest run --project site`), the site's own static builder.

**Spec:** `docs/superpowers/specs/2026-11-17-site-panel-review-design.md`

## Global Constraints

- Say only what is true. No certification, SLA, date for embedding, or attachment field.
- The Security page says only what exists: no list of what is missing.
- The founder's name is printed as "Andriy Kuktenko". No biography.
- The hero, the look, the navigation bar (`NAV` in `layout.ts`) and the plans' numbers don't change.
- The site's voice: plain sentences, no sales language, no dashes as punctuation in new copy. Glossary terms as `GLOSSARY.md` has them (Workspace, Version, Brand, Audit log).
- Every fact on the Security page matches `docs/runbook.md` ("What runs where") and `docs/privacy-policy.md`.

## Review Focus

- A phone-width footer with two more links in the "Livery" column: it still wraps without a horizontal scroll.
- The Markdown twins of the two pages have the same headings as their pages (the existing twin test covers every page in `pages()`).
- A buyer searching the Security page for "SOC 2" or "HIPAA" finds nothing that reads as a claim (Task 1's test).
- Typographer's quotes: new copy with apostrophes renders through `typographic` and sets no character the fonts lack (the existing font test covers every page).
- "Embedding planned" must not read as available: the answer starts "Not yet" (Task 3's test).

---

### Task 1: The Security page

**Files:**
- Create: `apps/site/src/pages/security.ts`
- Modify: `apps/site/src/site.ts` (import; add to `pages()` after `pricing`), `apps/site/src/layout.ts` (footer's "Livery" column)
- Test: `apps/site/test/site.test.ts`

**Interfaces:**
- Produces: `export const security: Page` at path `/security/`, trail `[["Security and data", "/security/"]]`, sources `["apps/site/src/pages/security.ts"]`.

- [ ] **Step 1: Write the failing test**, in `describe("the site's pages")`:

```ts
it("says where data lives and how it is kept apart, and claims no certification", () => {
  const page = shown(mainOf("/security/index.html"));
  for (const fact of ["Fly.io", "Virginia", "Neon", "Cloudflare R2", "Amazon SES", "Sentry", "PostHog", "row-level security", "30 days"])
    expect(page).toContain(fact);
  expect(page).not.toMatch(/SOC ?2|HIPAA|ISO ?27001|certified|compliant/i);
  expect(text("/index.html")).toContain('href="/security/"');
});
```

- [ ] **Step 2:** `pnpm vitest run --project site -t "claims no certification"`. Expected: FAIL, "the site has no /security/index.html".
- [ ] **Step 3: Write the page.** `pageHead`, then sections in the spec's order: where it runs, Workspaces kept apart, what Livery stores, recipients' data, who else handles data (a `table`: who, what for, what it sees), reporting a problem, `closing`. Facts: API on Fly.io in Virginia, United States; Postgres 17 on Neon, AWS us-east-1; published Versions in a private Cloudflare R2 bucket; uploaded images in a public one; Livery's own mail (sign-in links, invitations, test sends) through Amazon SES; keys, passwords and assistants' tokens stored as hashes; provider secrets encrypted; the SDK checks each download's signature (Ed25519); Sentry gets no request bodies, cookies, headers, query strings or IP addresses; PostHog gets the dashboard's product events; Google or GitHub only when someone signs in with them. Add the page to `pages()` and a "Security and data" footer link.
- [ ] **Step 4:** `pnpm vitest run --project site`. Expected: PASS, all tests.
- [ ] **Step 5: Commit**: `The site has a Security page: where data lives, how Workspaces are kept apart, who else handles it`

### Task 2: The About page

**Files:**
- Create: `apps/site/src/pages/about.ts`
- Modify: `apps/site/src/site.ts`, `apps/site/src/layout.ts` (footer link; `ORGANIZATION.founder`), `apps/site/src/facts.ts` (`export const FOUNDER = "Andriy Kuktenko"`)
- Test: `apps/site/test/site.test.ts`

**Interfaces:**
- Produces: `export const about: Page` at `/about/`; `FOUNDER` in `facts.ts`.

- [ ] **Step 1: Write the failing test:**

```ts
it("says who builds Livery, and what a customer keeps if it stops", () => {
  const page = shown(mainOf("/about/index.html"));
  expect(page).toContain("Andriy Kuktenko");
  for (const kept of ["last Version", "Export HTML", "your own provider"]) expect(page).toContain(kept);
  expect(text("/index.html")).toContain('href="/about/"');
  const organization = structuredData("/index.html").find((thing) => thing["@type"] === "Organization") as { founder?: { name: string } };
  expect(organization.founder?.name).toBe("Andriy Kuktenko");
});
```

- [ ] **Step 2:** run it. Expected: FAIL, "the site has no /about/index.html".
- [ ] **Step 3: Write the page.** Sections: who builds it (one founder, named, first person plural kept out: "I"); why it exists; "If Livery stopped" with id `if-livery-stopped` (`points`: the SDK keeps sending from the last Version it downloaded, restarts included; every email has Export HTML; sending stays on your own provider and domain; a self-hosted Render server keeps rendering from its disk cache); how to reach me (`SUPPORT_EMAIL`). `ORGANIZATION.founder = { "@type": "Person", name: FOUNDER }`.
- [ ] **Step 4:** `pnpm vitest run --project site`. Expected: PASS.
- [ ] **Step 5: Commit**: `The site has an About page: who builds Livery, and what you keep if it stops`

### Task 3: Embedding is planned, and no longer sold as absent

**Files:**
- Modify: `apps/site/src/pages/home.ts` (the FAQ answer, and the two "embed" sentences), `apps/site/src/pages/white-label.ts` (FAQ "Do my customers see Livery's name?")
- Create: `docs/adr/0118-an-embeddable-editor-is-planned-again.md`
- Test: `apps/site/test/site.test.ts`

- [ ] **Step 1: Write the failing test:**

```ts
it("says embedding is planned, not here, and doesn't sell its absence", () => {
  const home = shown(mainOf("/index.html"));
  expect(home).not.toMatch(/nothing for you to embed|no editor to build, embed/);
  expect(home).toMatch(/Not yet\. Today each business signs in to Livery/);
  expect(home).toMatch(/embed in your own product is planned/);
  expect(shown(mainOf("/white-label-transactional-emails/index.html"))).toMatch(/embed in your own product is planned/);
});
```

- [ ] **Step 2:** run it. Expected: FAIL on the first `not.toMatch`.
- [ ] **Step 3: Edit the copy.** Home: "you have no editor to build or maintain"; the tour's lead says what they get (their own sign-in, their own Workspace) without "nothing to embed"; the FAQ answer starts "Not yet. Today each business signs in to Livery's dashboard and sees only its Workspace.", then "An editor you can embed in your own product is planned. There's no date yet: write to support@… if you need it." White-label FAQ: add the planned sentence. ADR 0118: the owner decided on 2026-11-17, after the buyer panel, that an embeddable editor is planned again; ADR 0106 stands for the code (nothing is built, the dashboard is the only editor); what the site may say (planned, no date).
- [ ] **Step 4:** `pnpm vitest run --project site`. Expected: PASS.
- [ ] **Step 5: Commit**: `The site says an embeddable editor is planned, and stops selling "nothing to embed"`

### Task 4: The paid-plan path and the smaller gaps

**Files:**
- Modify: `apps/site/src/pages/pricing.ts` (the plans note, the FAQ "How do we move to a paid plan?", the closing), `apps/site/src/pages/home.ts` (`QUESTIONS`)
- Test: `apps/site/test/site.test.ts`

- [ ] **Step 1: Write the failing test:**

```ts
it("answers the smaller questions buyers asked", () => {
  const home = shown(mainOf("/index.html"));
  expect(home).toContain("Postmark");
  expect(home).toMatch(/attach/i);
  expect(home).toContain("one business, not a platform");
  expect(home).toContain("What if Livery shuts down?");
  expect(text("/index.html")).toContain('href="/about/#if-livery-stopped"');
  expect(shown(mainOf("/pricing/index.html"))).toMatch(/switched on by hand/);
});
```

- [ ] **Step 2:** run it. Expected: FAIL on "Postmark".
- [ ] **Step 3: Edit the copy.** Home FAQ: the provider answer adds "Postmark and others connect over SMTP"; new questions "Can an email carry an attachment, like a PDF ticket or a calendar file?" (not when Livery sends; `render()` with the SDK and send the HTML yourself, attachment included), "We're one business, not a platform. Is Livery for us?" (yes: one Workspace, Free or Brand), "What if Livery shuts down?" (two sentences and the link to `/about/#if-livery-stopped`). Pricing: "Livery is new and has no checkout yet, so paid plans are switched on by hand" and "The founder answers"; keep the mailto and "agree payment with you by email".
- [ ] **Step 4:** `pnpm vitest run --project site`. Expected: PASS.
- [ ] **Step 5: Commit**: `The site answers Postmark, attachments, single businesses and shutdown, and says why plans start by email`

### Task 5: Check it whole

- [ ] **Step 1:** `pnpm run lint && pnpm run typecheck && pnpm run glossary && pnpm vitest run --project site`. Expected: all pass. (The full `pnpm check` runs before the push.)
- [ ] **Step 2:** `pnpm --filter @livery/site dev`, open `/security/`, `/about/`, the home FAQ and the footer at 1280 and 390 wide, dark and light. Expected: no horizontal scroll, the two footer links present, tables readable on a phone.
- [ ] **Step 3:** Commit the spec and plan with the work if not yet committed.
