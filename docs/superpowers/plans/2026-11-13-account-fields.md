# Account fields and "fields" everywhere: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Account defines fields once (name, type, example, fixed key such as `move_out_date`) that every email of every Workspace inherits, and the editor says "fields" instead of "details" everywhere.

**Architecture:** A new `account_fields` table (Account-isolated) with Account routes; one function, `withAccountFields`, merges them into each Template's schema and sample wherever drafts are compiled (publish, preview, test send), beside `withLockedElements`. The editor reads them from a Workspace route, shows them as their own group in "Insert a field" and read-only in ⋯ › Fields, and manages them (with the existing per-Workspace fields) on a new Account › Fields page. Email writes refuse an Account key.

**Tech Stack:** TypeScript, Hono + `@hono/zod-openapi` (contract in `packages/contract`), Drizzle + Postgres RLS (PGlite in tests), React + TanStack Router/Query, Vitest (Seam 1), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-13-account-fields-design.md` (read it first; it records the user's decisions and the calls made).

## Global Constraints

- Work on branch `account-fields` (from `remove-embed`). Commit after each task. Don't push.
- Repo rules (AGENTS.md): contract first (`API_ROUTES` in `packages/contract/src/routes.ts`); every table `pgTable.withRLS` with `accountIsolation`; Account rows through `withAccount()`, Workspace rows through `withWorkspace()`; `as const` unions, no `enum`; GLOSSARY terms; `pnpm db:generate` writes the migration, committed.
- Tests through Seam 1 (`apps/api/test/harness.ts`) and Playwright; targeted runs only while working; `pnpm check` once at the end of each task that touches code. No full e2e suite, no `pnpm test:pg`.
- Field types are the email's: `EMAIL_DETAIL_TYPES` (`text`, `number`, `date`, `link`) and their JSON Schema shapes from `emailDetailsDefinition` (`packages/contract/src/email-details.ts`). Reuse that module; don't write a second schema mapping.
- A typed key matches `/^[A-Za-z][A-Za-z0-9_]{0,59}$/` and isn't `theme`, `workspace`, `item` or `forloop`; without one, the key is `emailDetailKey(name, taken)`. A key never changes after creation.
- Exact words (copy): "Insert a field"; menu groups "This email's fields", "<Account name>'s fields", "Your workspace's fields"; "Add a field…"; ⋯ menu entry and dialog title "Fields"; Settings › Fields; Account nav "Fields"; its sections "Sent by your app with each email" and "Filled in by each workspace"; email-write refusal message `<Account name> already has a field called “<name>”: use that one`.
- Code identifiers may keep `detail` names; only user-facing words, docs and new code use "field".
- Existing keys, stored schemas and app sends keep working unchanged.

## Review Focus

- A code-pushed email declares `move_out_date` as a number, then an admin adds Account field `move_out_date` as a date: creating it is refused, naming the email (Task 1 test).
- An Account field used only inside an Account section or a saved Starter: removing it is refused, naming where (Task 1 test).
- A Workspace's own email already has a field named "Move-out date" (key `moveOutDate`) when the admin adds the Account field "Move-out date" (`move_out_date`): allowed; the menu shows both, in their own groups (Task 5 e2e).
- An Account with no Account fields: no empty "<Account>'s fields" group anywhere (Task 5 e2e).
- A Workspace Manager or Editor (not an Account Owner/Admin) can read Account fields but writing them answers 403 (Task 1 test).

---

### Task 1: Account fields stored, with their API

**Files:**
- Create: `packages/contract/src/account-fields.ts`
- Modify: `packages/contract/src/routes.ts`, `packages/contract/src/index.ts` (export)
- Modify: `apps/api/src/db/schema.ts` (new table), then `pnpm db:generate` → `apps/api/drizzle/<timestamp>_account_fields/`
- Create: `apps/api/src/account-fields.ts`, `apps/api/src/routes/account-fields.ts`
- Modify: `apps/api/src/app.ts` (register), the Account audit wording (`apps/api/src/account-audit.ts`), roles matrix test
- Test: `apps/api/test/account-fields.test.ts`

**Interfaces:**
- Produces (contract):
  - `AccountField = { key: string; name: string; type: EmailDetailType; example: string }` (zod `AccountField`, openapi name "AccountField").
  - `NewAccountField = { name: string; type?: EmailDetailType /* default "text" */; example?: string; key?: string }`; `AccountFieldChange = { name?: string; type?: EmailDetailType; example?: string }`.
  - Routes: `listAccountFields` GET `/v1/accounts/{accountId}/fields` → `{ fields: AccountField[] }`; `createAccountField` POST same → 201 `AccountField`; `updateAccountField` PATCH `/v1/accounts/{accountId}/fields/{key}` → `AccountField`; `deleteAccountField` DELETE same → 204; `workspaceAccountFields` GET `/v1/account-fields` (Workspace-scoped, any Member) → `{ account: string /* name */; fields: AccountField[] }`.
  - Refusals: 400 `invalid_key` (bad or reserved key), 400 `invalid_sample` (example not of its type, `emailDetailExampleProblem`), 409 `field_exists` (key taken in the Account), 409 `field_in_use` with `uses: { workspace: string; email: string | null; where: "email" | "starter" | "section" | "common" }[]` (for type change, delete, and for create when an editor-made email declares the key or a code email declares it with another type).
- Produces (API, `apps/api/src/account-fields.ts`):
  - `readAccountFields(tx: AccountTx, accountId: string): Promise<AccountField[]>` (in their order of creation, `position`).
  - `accountFieldUses(db: Database, accountId: string, key: string): Promise<FieldUse[]>`: for each Workspace of the Account in its own `withWorkspace`, Templates whose schema declares `key` or whose drafts/live Version text read it; Starters and sections (Workspace and Account) that read it; common templates' draft and published content. Reading = `slotVariables` from `@livery/compile` on the Liquid sources (subject, preview text, Element text), first path segment equals `key`.
  - Table `account_fields`: `id`, `account_id` (cascade), `key`, `name`, `type`, `example`, `position` (int), `created_at`; unique `(account_id, key)`; `accountIsolation`.
- Auth: writes by the Account's Owners/Admins (signed in) and by the Account's developer key; reads of `/v1/account-fields` by any Member or key of the Workspace. Writes go in the Account's activity ("Added the field “Move-out date” every email can use", etc.).

- [ ] **Step 1: Write the failing API tests** in `apps/api/test/account-fields.test.ts` (Seam 1; set up an Account with two Workspaces as `common-templates.test.ts` does):
  - `"an Owner adds a field with a typed key, every Workspace reads it"`: POST `{ name: "Move-out date", type: "date", example: "2027-01-31", key: "move_out_date" }` → 201 with that key; GET `/v1/account-fields` in each Workspace → `{ account: <name>, fields: [that field] }`.
  - `"a key is made from the name when none is typed"`: POST `{ name: "Resident name" }` → key `residentName`.
  - `"keys are checked"`: keys `"1st"`, `"move-out"`, `"workspace"` → 400 `invalid_key`; a second `move_out_date` → 409 `field_exists`; example `"tomorrow"` for a date → 400 `invalid_sample`.
  - `"renaming and a new example apply, the key never changes"`: PATCH `{ name: "Move out", example: "2027-02-01" }` → same key, new name/example.
  - `"a field in use can't change type or go"`: an email's Element text reads `{{ move_out_date }}` → PATCH `{ type: "text" }` and DELETE → 409 `field_in_use` naming the Workspace and email; the same for a use only in an Account section, and only in a saved Starter.
  - `"creating a key an email already declares"`: an editor-made email with own field key `move_out_date` → 409 `field_in_use`; a code-pushed email declaring `move_out_date` as a number while the new field is a date → 409; as a date → 201.
  - `"only Owners and Admins write"`: a Workspace Manager signed in → POST 403, GET `/v1/account-fields` 200; the Account developer key → POST 201.
- [ ] **Step 2: Run them to verify they fail:** `pnpm vitest run --project api account-fields` → FAIL (routes don't exist).
- [ ] **Step 3: Add the contract, table and migration** (`pnpm db:generate`, commit the SQL), then implement `apps/api/src/account-fields.ts` and the routes as in Interfaces.
- [ ] **Step 4: Run** `pnpm vitest run --project api account-fields row-level-security roles` → PASS.
- [ ] **Step 5: Commit** `api: an Account's fields, every email's to use, with keys of their own`.

### Task 2: Every email inherits them when compiled, previewed and test-sent

**Files:**
- Modify: `apps/api/src/account-fields.ts` (add `withAccountFields`)
- Modify: `apps/api/src/publish.ts:178-191` (`compileDraft`), `apps/api/src/preview.ts:67-80` (`compileDrafts`), and the common template compile check against a target Workspace (`apps/api/src/common-templates.ts`, wherever it compiles a draft for a Workspace)
- Test: `apps/api/test/account-fields.test.ts` (more cases)

**Interfaces:**
- Consumes: `readAccountFields` (Task 1).
- Produces: `withAccountFields(tx: WorkspaceTx, workspaceId: string, draft: Draft): Promise<Draft>`: for each `DraftTemplate`, adds each Account field to `schema.properties` (as `emailDetailsDefinition` writes it, with `title`) unless the schema already declares that key, and to `sample` unless the sample has it. The Account is the Workspace's (`workspaces.account_id`). Versions' Source isn't changed (Account fields aren't snapshotted).

- [ ] **Step 1: Write the failing tests:**
  - `"an email reads an Account field and publishes"`: Account field `move_out_date` (date, example `2027-01-31`); an email's Text reads `Move out by {{ move_out_date | format_date: "long" }}` → POST `/v1/publish` 200 with no `variables` check; the SDK fake bundle server renders with `{ move_out_date: "2027-03-01" }` → text contains "March 1, 2027".
  - `"preview and test send show the Account's example"`: preview of that email contains "January 31, 2027".
  - `"a rename doesn't change any email"`: after PATCH name, `GET /v1/drafts/status` shows nothing to publish.
- [ ] **Step 2: Run** `pnpm vitest run --project api account-fields` → the new cases FAIL ("which its schema doesn't declare").
- [ ] **Step 3: Implement `withAccountFields`** and call it in `compileDraft` and `compileDrafts` (outermost, after `withLockedElements`), and in the common template's target-Workspace compile.
- [ ] **Step 4: Run** `pnpm vitest run --project api account-fields publish preview common-templates golden` → PASS (if golden files move, read the diff, then `-u`).
- [ ] **Step 5: Commit** `api: every email reads its Account's fields`.

### Task 3: Email writes keep away from Account keys; developers see the fields

**Files:**
- Modify: `apps/api/src/routes/templates.ts` (`pushTemplate`, around line 122), `apps/api/src/common-details.ts` / `apps/api/src/routes/common-templates.ts` (`setCommonTemplateDetails`)
- Modify: `packages/contract/src/template.ts` (`listTemplates` and `getTemplate` responses gain `accountFields: AccountField[]`), and the refusal schemas
- Modify: `packages/mcp/src/index.ts` (template read tools return `accountFields`), `apps/editor/src/send-snippets.ts` (the snippet's `data` lists Account fields after the email's own, with their examples)
- Modify: `packages/cli` push output only if it prints refusals by code (check `variables_in_use` handling there)
- Test: `apps/api/test/account-fields.test.ts`, `packages/mcp` test touching template reads, the send-snippet unit test if one exists

**Interfaces:**
- Consumes: `readAccountFields`.
- Produces: refusals on email writes: 409 `account_field` with message `<Account name> already has a field called “<name>”: use that one` when an editor-made email's or a common email's schema declares an Account key; for a code push, only when the declared type differs (409 `account_field`, message naming the field and both types).

- [ ] **Step 1: Write the failing tests:** editor-source PUT `/v1/templates/{key}` declaring `move_out_date` → 409 `account_field` with that message; code push declaring it as `{ type: "string", format: "date" }` → 200, as `{ type: "number" }` → 409; common email details PUT declaring it → 409; GET `/v1/templates` → `accountFields` equals the Account's fields.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the checks (compare declared property type via the same mapping as `emailDetailsOf`), the response field, the MCP and snippet changes.
- [ ] **Step 4: Run** `pnpm vitest run --project api account-fields templates common-templates` and `pnpm vitest run --project mcp` (or the project the MCP tests live in) → PASS.
- [ ] **Step 5: Commit** `api: an email's own fields can't take an Account's key; the Template API, MCP and snippet list the Account's`.

### Task 4: Account › Fields page with two sections

**Files:**
- Create: `apps/editor/src/pages/account-fields-page.tsx`
- Modify: `apps/editor/src/router.tsx` (route `/a/$accountId/fields`), `apps/editor/src/pages/account-area.tsx` (nav item "Fields", after "Common emails"), `apps/editor/src/pages/details-page.tsx` (remove `AddField`/`RemoveField`; for Owners/Admins a line "Add fields every workspace fills in on Account › Fields" linking there; page title and nav label become "Fields")
- Test: `apps/editor/e2e/account-fields.spec.ts`

**Interfaces:**
- Consumes: Task 1 routes; the existing `/v1/accounts/{accountId}/detail-fields` routes (unchanged) for the second section.
- Produces: the page. Section "Sent by your app with each email": a list (name, type, example; key shown when developer details are on) with add (name, type, example, optional key under "Key for developers"), edit name/example (type editable only when unused: show the API's `field_in_use` message inline), remove (the API's refusal shown in words, naming the emails). Section "Filled in by each workspace": today's Account-added Workspace fields (App name…) with add and remove, moved from Settings. Only Owners/Admins see the page's controls; others don't see the nav item.

- [ ] **Step 1: Write the failing e2e** `account-fields.spec.ts`:
  - `"an Owner adds Move-out date with a key, and App name, on Account › Fields"`: both appear in their sections; the key `move_out_date` shows with developer details on.
  - `"a field an email uses can't be removed, and says where"`.
  - `"Settings › Fields fills in App name but adds no fields; it links to Account › Fields"`.
- [ ] **Step 2: Run** `pnpm test:e2e account-fields` → FAIL.
- [ ] **Step 3: Implement** the page, route, nav item and the Settings changes (UI help in ⓘ tooltips, not paragraphs).
- [ ] **Step 4: Run** `pnpm test:e2e account-fields workspace-details account-area` → PASS.
- [ ] **Step 5: Commit** `editor: Account › Fields, for what the app sends and what each workspace fills in`.

### Task 5: "Fields" in the email editor, with the Account's group

**Files:**
- Modify: `apps/editor/src/components/variable-picker.tsx` (groups and words, around lines 120-140 and 280-340), `apps/editor/src/pages/email-details.tsx` (dialog title "Fields", Account fields listed read-only with a lock and "<Account>'s field"), `apps/editor/src/pages/add-detail.ts` ("Add a field…": a name matching an Account field's name, ignoring case, spaces and punctuation, offers "Use <Account>'s “<name>”" which inserts it instead), `apps/editor/src/pages/template-page.tsx` and `apps/editor/src/pages/common-email-page.tsx` (read `/v1/account-fields`, pass names to `setVariableNames` and the picker), every other user-facing "detail"/"details" in `apps/editor/src` (menus, tooltips, Publish review "Field “…”", errors, empty states)
- Test: `apps/editor/e2e/account-fields.spec.ts` (more), and the specs whose words change (`new-email`, `common-emails`, `plain-words`, `chip-field`, `workspace-details`, `info-tips`: update expectations)

**Interfaces:**
- Consumes: `GET /v1/account-fields` → `{ account, fields }`; `AccountField`.
- Produces: picker groups in this order: "This email's fields", "<Account>'s fields" (omitted when empty), "Your workspace's fields"; "Add a field…" last. Chips of Account fields show their example in the canvas like any field.

- [ ] **Step 1: Write the failing e2e cases:**
  - `"a Manager inserts Move-out date in a building's email; it previews with the Account's example"`: menu shows group "Elevated Living's fields" (use the seeded Account's name) with "Move-out date"; after insert the canvas chip reads the example.
  - `"Add a field… named like the Account's field offers it instead"`: typing "move-out date" shows "Use Elevated Living's “Move-out date”", choosing it inserts the Account field and adds no own field.
  - `"an email's own field named like the Account's keeps working, in its own group"` (Review Focus 3).
  - `"no Account fields: no empty group"` (Review Focus 4).
  - `"⋯ › Fields lists the Account's fields locked"`.
- [ ] **Step 2: Run** `pnpm test:e2e account-fields` → the new cases FAIL.
- [ ] **Step 3: Implement**, then sweep `apps/editor/src` for user-facing "detail" words (grep `detail`, `Detail` in JSX text, `aria-label`, `title`, toasts) and change them to "field(s)".
- [ ] **Step 4: Run** `pnpm test:e2e account-fields new-email common-emails plain-words chip-field workspace-details info-tips` and `pnpm check` → PASS.
- [ ] **Step 5: Commit** `editor: fields, not details; the Account's fields in Insert a field and ⋯ › Fields`.

### Task 6: Glossary, ADR and docs

**Files:**
- Modify: `GLOSSARY.md` ("Detail" → **Field**; add **Account field**; "Workspace details" → **Workspace field(s)**; `_Avoid_` lists: drop "custom field", add "detail"), `glossary-allowlist.txt` as the check needs
- Create: `docs/adr/0107-fields-an-accounts-own-and-one-word-for-them.md` (rename; approach B; key rules; uses; developer key; ADR 0100 superseded in part, and a line at the top of 0100 saying so)
- Modify: `docs/architecture.md` (new files), `docs/developers.md` and `packages/sdk/README.md` (the Account's fields: keys, `accountFields` in the Template API, sending them with any email), `apps/readme-examples` if a README code block changes
- Move: `docs/superpowers/specs/2026-11-13-account-fields-design.md` stays committed with the plan.

- [ ] **Step 1:** Write the GLOSSARY entries and the ADR (Context, Decision, Consequences as other ADRs).
- [ ] **Step 2: Run** `pnpm run glossary` and `pnpm run lint` → PASS (fix wording the check flags).
- [ ] **Step 3: Run** `pnpm check` → PASS.
- [ ] **Step 4: Commit** `docs: fields, the Account's own (ADR 0107), glossary and developer docs`.
