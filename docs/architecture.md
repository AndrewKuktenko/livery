# Where things live

The file-by-file map behind `AGENTS.md`'s "Where things live". Look a file up here before searching for it; when you add a module of the kind listed, add its line.

## `packages/contract`

Every Zod schema and route. New endpoints start here, and go in `API_ROUTES` (`src/routes.ts`), which types the editor's `hc` client.

## `apps/api/src`

The core:

- `app.ts` wires routes from `routes/`.
- `db/client.ts` holds the raw client, `withWorkspace()` and the other RLS scopes; `db/schema.ts` holds tables.
- `publish.ts` is the publish pipeline.
- `auth/` holds roles, the auth middleware, the Better Auth adapter (the only code that knows Better Auth) and `assistants.ts`, which turns an assistant's OAuth access token into its Member for `/mcp` (ADR 0033; its tables are in `db/assistant-schema.ts`).
- `mail/`: Livery's own mail (SES sender, in-memory outbox).
- `editor.ts` serves the built editor (ADR 0029); `editor-telemetry.ts` writes the editor's Sentry and PostHog settings into its page from the environment (ADR 0112). `sentry.ts` is the server's own Sentry.

Who may publish:

- `agent-publishing.ts`: what developer keys (agents) may publish; `publish-requests.ts` their requests (ADR 0022), with `moot-requests.ts` closing the requests a publish, Go back or Use theirs made moot (ADR 0053).

Designs, sections and Starters:

- `body-designs.ts`: Body designs and the Element Slots they no longer use (contract in `packages/contract/src/body-design.ts`).
- `routes/shared-slots.ts`: Shared Slots, the Layout's own Slots that compile merges into each Template, a developer feature the editor doesn't show (ADR 0044, `withSharedSlots` in `packages/compile/src/locales.ts`).
- `saved-sections.ts` Saved sections and `section-drafts.ts` their drafts (`sections/{id}`), which compile puts in place of synced Elements (`packages/compile/src/sections.ts`, ADR 0066); `account-sections.ts` an Account's sections, which a common email holds synced and each revision puts in place Locked (ADR 0079).
- `starters.ts`: New email's Starters, built in (`packages/compile/src/starters.ts`) or saved by a Workspace, the gallery that lists them with the Account's, and copying one into a new Template.

Common emails:

- `common-templates.ts`: an Account's common Templates and each Workspace's copy (`common`/`own`, Use theirs, Keep mine), and the Account's own Starters ("Starting templates", listed, saved and deleted there). A common email's text in other languages is its content's `translations`, written by `/texts/{slot}/{locale}` and removed whole by `/languages/{locale}`; delivery writes every language to each copy (ADR 0122).
- `common-publish.ts`: the worker's jobs (`common-template-publish`, the fan-out, and `common-template-remove`, which publishes a taken-back copy's removal; a removal is kept in `common_template_removals` until it lands, ADR 0085).
- `own-version.ts`: the hook draft writes call (ADR 0060; jobs in `jobs.ts`, run in process by `inlineJobs` in the dev API and tests).
- `worker-jobs.ts`: every job the pg-boss worker runs and its schedule, started by `worker.ts` as its own process or by `main.ts` with `LIVERY_WORKER=inline`, as production's one machine does (ADR 0113; the choice is `workerModeFromEnv` in `startup.ts`).
- `common-changes.ts`: the change list a common email's Publish shows, a text changed in another language named by it; `locked-elements.ts` the Elements an Admin Locked in them, refused to Workspace writes and put back at every compile, in each language the Account wrote (ADR 0067, 0122).
- `common-details.ts`: a common email's details, written to its draft (`/details`): the detail its text still reads that a write may not remove, and the details an `own` copy gets with the Locked Elements that read them (ADR 0105).

Account fields (ADR 0107):

- `account-fields.ts`: an Account's fields (`account_fields`, the migration `account_fields`): reading, adding, changing and removing them, `withAccountFields` (adds them to every email's schema and sample at publish, preview, test send and checks), `accountFieldUses` (where one is read or declared, for the refusals) and `accountFieldRefusal` (an email's own field can't take an Account key; a code push only with the same type).
- `routes/account-fields.ts`: `/v1/accounts/{accountId}/fields` for Owners, Admins and Account developer keys, and `GET /v1/account-fields` for a Workspace. The contract is `packages/contract/src/account-fields.ts`; the Template API's `accountFields` is in `packages/contract/src/template.ts`.
- `workspace-details.ts` and `routes/details.ts`: the fields an Account adds to every Workspace's own (App name), listed at `GET /v1/accounts/{accountId}/detail-fields` for Account › Fields.

Accounts and Workspaces:

- `workspaces.ts`: Accounts, Workspaces and their readable slugs (ADR 0062); `routes/workspaces.ts` creates Workspaces, also for an Account developer key (`account_key` principal, `auth/middleware.ts`).
- `account-theme.ts`: the Theme an Account's new Workspaces start with (ADR 0063).
- `template-delete.ts`: deleting an email (ADR 0064).
- `audit-summary.ts`: the audit log's sentences in a Manager's words (ADR 0072); `account-audit.ts` the Account's own audit log (ADR 0073).
- `plans.ts`: Plans, the monthly allowance and the Workspace limit, set only by the operator script `src/set-plan.ts` (ADR 0054), and the plan's emails and editors (ADR 0116, 0124): `checkTemplateRoom`, called where a Workspace's own email (`routes/templates.ts`, the push; counted per Workspace) or a common email (`common-templates.ts`; counted per Account) is inserted, and `checkEditorRoom`, called by the routes that invite or give someone a role that edits (`routes/workspaces.ts`, `routes/accounts.ts`). Livery takes no payments (ADR 0124): Free is `FREE_PLAN` in `packages/contract/src/plan.ts` and its row in the migrations.
- "How did you hear about Livery?": `accounts.heard_from` and `heard_from_detail`, read and written by `readHeardFrom` and `writeHeardFrom` in `workspaces.ts` through `GET` and `PUT /v1/accounts/{id}/heard-from` (`routes/accounts.ts`, Owners only), contract `packages/contract/src/heard-from.ts`. The editor asks once on Emails (`pages/heard-from.tsx`).
- `routes/email-confirmation.ts`: the "Confirm your email" link a password sign-up gets, sent and opened (ADR 0086; the link itself is made in `auth/better-auth.ts`).
- Continue with Google and GitHub (ADR 0115): each provider is on when `signInProvidersFromEnv` (`startup.ts`) finds its app's ID and secret; `auth/better-auth.ts` configures Better Auth's providers, the linking rule, the refusal of unverified provider emails and the stripped tokens, and serves `/v1/auth/sign-in/social` and `/v1/auth/callback/{google,github}` only for providers that are on; `routes/sign-in-options.ts` tells the editor which (`GET /v1/sign-in-options`, signed out). The editor's buttons and refusal messages are in `apps/editor/src/pages/sign-in.tsx`; the tests fake both providers in `apps/api/test/fake-sign-in-providers.ts`.
- `notifications.ts`: notification emails, their batching and the worker's round; `notification-events.ts` who gets each and what it says (ADR 0065).

Checks and fetches:

- `screenshots.ts`: preview screenshots.
- `public-fetch.ts` (`fetchPublic`): the one way to fetch a URL a draft or person gives the API, public addresses only; `link-checks.ts` the publish check's link fetches through it (ADR 0058).
- `test-sends.ts`: the test-send rules (what a test may go out with is `canSendTest` in `packages/contract/src/test-sends.ts`, ADR 0092).

Sending:

- `sending.ts`: `POST /v1/send`, Sending methods, Provider connections and the Sent log (ADR 0051, 0052), with `providers.ts` (the send adapters server-side), `secrets.ts` (`LIVERY_SECRETS_KEY`) and `sent-log-purge.ts` (the worker's daily job).
- `stored-files.ts`: the worker's job that removes a deleted Account's bundles, manifests and images from storage, after `DELETE /v1/accounts/{id}` deleted its rows (ADR 0120). `storage/` lists and deletes by an owner's prefix (`removeAll`), and refuses a prefix that isn't an ID whole.
- `builtin-sending.ts`: built-in sending's Sending domains (a Workspace's own, or the Account's, which every Workspace on built-in sending uses unless it verified its own, ADR 0078), daily cap and pause on bounces, with `routes/sending-domain.ts` (and the SNS webhook `POST /webhooks/ses`), `builtin-sending-env.ts` (`LIVERY_BUILTIN_SENDING`), `sending-domain-check.ts` (the worker's domain check) and `mail/ses-identities.ts` and `mail/sns.ts` (ADR 0059).

## `packages/render` and `packages/compile`

`packages/render` is the only place Liquid runs. `packages/compile` turns Layout, Slots and Body designs into a bundle (server-only):

- `design.ts` places a design in the Layout (ADR 0042), a Box holding Columns and a row's look included (ADR 0091), a band starting or ending the card reaching its edge (`isBand` in `packages/contract/src/body-design.ts`, ADR 0110), and makes Columns fitted to their content one centred table after MJML (`fittedColumns`, ADR 0108).
- `paragraphs.ts` writes a text's paragraph spacing (ADR 0089).
- `phone.ts` fits an email to phones: phone classes on a design's tags and words, then one phone `<style>` (ADR 0104, the rule in `packages/contract/src/phone.ts`; the designer's Mobile view draws it with `designer/phone.ts`). A design kept as designed on phones (`phones: "keep"`) is marked for its Texts' own phone sizes only (ADR 0109).
- `defaults.ts` holds the Theme's defaults, the email's width (`emailWidth`, ADR 0088) and the card's frame (ADR 0090) among them. The default Layout (`packages/contract/src/layout.ts`) shows the card margin beside the card on narrow screens (`lv-card`, ADR 0109).
- `ready.ts`: the "Ready to send?" checks; `addresses.ts` how checks word an address and which are unsafe.

## `apps/editor/src`

The operator dashboard.

- `router.tsx` (code-based routes), `pages/`, `api.ts` (typed client), `data.ts` (queries).
- Each page's code loads when it's opened (`lazyRouteComponent` in `router.tsx`); the first load carries sign-in and the two shells (`pages/workspace-shell.tsx`, `pages/account-area.tsx`). What a shell or the Emails list needs from a page's module is in a small module of its own, so a static import never brings the page along: `pages/publish-part.ts` (the parts that publish and their change counts), `pages/change-paths.ts` (which draft paths a diff changes), `pages/plan-notice.tsx`, `pages/alerts-visit.ts`, `pages/critical-badge.tsx`, and `emailName` in `pages/template-title.ts`.
- `saving.tsx`: autosave, and the gates an edit is asked through.
- `telemetry.ts`: error reports and product events, if the page names where to send them (ADR 0112): `track` and its typed `TelemetryEvents`, `setPerson` (the opaque ID both use, and when a sign-in is counted), and `telemetry/sentry.ts` and `telemetry/posthog.ts`, each SDK's chunk with its scrubbing. PostHog keeps nothing in the browser (ADR 0121).
- `recipients.ts`: who a Send goes to, read from what was typed or pasted.
- `components/ui/info-tip.tsx` (`InfoTip`): the ⓘ beside what it explains. Help goes there, not in paragraphs on the page.
- `components/variable-picker.tsx`: Insert a field, in three groups (the email's, the Account's, the Workspace's); `pages/add-detail.ts` is its "Add a field…", in a Workspace's email or a common email's draft (ADR 0105, 0107). `pages/email-details.tsx` has the ⋯ menu's Fields dialog (`DetailsDialog`), which both use. `field-output.ts` reads a Liquid output that prints one field through filters (`{{ pickedUpAt | format_date: "long" }}`) for its chip and the chip's menu, and is how a date field goes in (`fieldToken`, ADR 0111).
- `pages/account-fields-page.tsx`: Account › Fields, "Sent by your app with each email" (the Account's fields) and "Filled in by each workspace" (what the Account adds to every Workspace's own fields, filled in on Settings › Fields, `pages/details-page.tsx`).
- `account-fields.ts`: holds the open email's Account fields (`setAccountFields`, set by `pages/template-page.tsx` and `pages/common-email-page.tsx` as they render), which Insert a field, its "Add a field…", the chips and the Fields and Send dialogs read: their names, keys and examples, and the Account's field named like a new one (ADR 0107).
- `send-snippets.ts`: the email's "Send from your app" code (`pages/send-from-app.tsx`) in curl, Node, Python and PHP; `snippetData` fills its `data` with the email's examples and its Account's fields'.
- `languages.ts` and `pages/language-switcher.tsx`: an email's languages (ADR 0119). `languages.ts` names them (`languageName`), finds them from the text that exists (`emailLanguages`, with its synced sections', `syncedSections`) , counts what still shows the English (`stillInEnglish`) and finds the languages the live email has (`liveLanguages`: Send offers a language once its text is published); the switcher, "Add a language" and "Remove French…" are the email page's (`?language=`, `pages/template-page.tsx`) and a Saved section's. The designer marks a text "In English" by `inEnglish` (`designer/model.ts`). A common email has them on the Account's page too (`pages/common-email-page.tsx`, ADR 0122): `commonSlots` and `commonTexts` read its draft's `translations` as an email's text is read. On a Workspace's copy the languages are the Account's (`CommonCopy.languages`): none is added there (`accountWritesLanguages`), one of the Account's isn't removed, and Compare (`pages/common-copy.tsx`) shows the language open.
- `pages/email-publish.tsx` and `pages/email-history.tsx`: each email, the Brand and the details publish on their own; an email's History goes back on it alone (ADR 0053).
- `designer/`: the body designer both share. `rich-text.tsx` is a text Element's Tiptap editor and `liquid-html.ts` reads and writes its HTML with Liquid (ADR 0043); `sections.tsx` Save as section, the palette's Sections and a synced block's properties, with `pages/section-page.tsx` a section's own page and publish (ADR 0066).

Smoke tests are in `apps/editor/e2e`.

## Packages for developers

- `packages/mcp`: the MCP tools, shared by `livery mcp` and the API's `/mcp` (`apps/api/src/remote-mcp.ts`, ADR 0036), which answers only on the base URL's host (`mcpOnlyAt`, ADR 0114).
- `packages/sdk` (`liverymail`) and `packages/cli` (`livery`): the MIT packages.
- `packages/send-smtp`, `send-mailgun`, `send-ses`, `send-resend` and `send-sendgrid`: send adapters (interface in `packages/sdk/src/send.ts`).

Developer-facing features (the SDK, CLI, MCP, Render server, snapshots, custom Layouts and Shared Slots) are gathered in `docs/developers.md`; the editor shows none of the last two.

## Other apps

- `apps/render-server`: the Render server, `POST /v1/render` over a pool of SDKs (`src/sdks.ts`), hosted or self-hosted (ADR 0041). `src/app.ts` is `createRenderServer`; its routes and error codes are in `packages/contract/src/render-api.ts` (`RENDER_SERVER_ROUTES`, not `API_ROUTES`). Its tests (`test/harness.ts`) run it in memory against Seam 2's fake bundle server. Its docs, with the examples in curl, Python, Ruby, PHP and Go, are `docs/render-api.md`.
- `apps/readme-examples`: every code block in the READMEs, as `// #region readme` regions its tests run against the in-memory dev API (`pnpm vitest run --project readme`).
- `apps/reference-app`: Stayline, a demo app: one Account with three Workspaces (Metro Suites, Harbor Lodge, Seaside Inn), a common Booking confirmed and each Workspace's own emails, seeded through the API and `livery push`, sending through the SDK with an Account send key and the SMTP adapter. `src/workspace.ts` holds its Workspaces, Themes and emails.
- `apps/site`: liverymail.com, built to static files (ADR 0117). `src/site.ts` is `buildSite`, every file by its path; `src/content.ts` holds the pieces a page is written in, each rendered as HTML and as the page's Markdown twin; `src/pages/` are the pages, `src/docs.ts` turns the READMEs into the documentation pages, `src/pages/legal.ts` serves `docs/privacy-policy.md`, `docs/terms-of-service.md` and `docs/dpa.md` as `/privacy/`, `/terms/` and `/dpa/` (change a policy there, and what it says of the product with the product), `src/facts.ts` holds the plans and addresses, and `src/layout.ts` the head, header and footer. Its tests (`test/site.test.ts`) read the built files.

## Tests

- `apps/api/test`: Seam 1 (`harness.ts`; `oauth-flow.ts` runs an assistant's OAuth flow). `packages/sdk/test`: Seam 2 (`fake-bundle-server.ts`).
- Code that never runs in a request (env readers, the worker, operator scripts, the SES sender, the agent hooks) is tested at its own entry point, listed in `docs/adr/0030-code-outside-a-request-is-tested-at-its-own-entry-point.md`.
- Adapters have contract tests in `packages/send-*/test` (local SMTP server, and fake Mailgun, SES, Resend and SendGrid via `fetch`).
- Golden files of the compiled emails (one per Layout × Theme fixture, and one per Body design fixture with its SDK render) are in `apps/api/test/golden/`.

## Agent tooling

- `.claude/settings.json` runs `scripts/agent-hooks/bash-guard.ts` before every Bash command: it refuses shell edits (`sed -i`, `perl -i`, a Python heredoc that writes) in favour of the Edit tool, and asks the person before `gh pr merge` while the PR's checks are pending or failing, saying so when CI never ran (rules in `bash-rules.ts`).
- `scripts/git-hooks/pre-push` runs `pnpm check` before every push; `pnpm install` points `core.hooksPath` at it (the root `prepare` script).
- `scripts/e2e-linux.sh` (`pnpm test:e2e:linux`) and `scripts/preview.ts` (`pnpm preview`, ports from `preview-ports.ts`, free on both loopbacks; it prints the addresses once both servers answer).
