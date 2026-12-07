# Common emails in several languages: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Account writes a common email in several languages, and every Workspace's copy gets them, Locked blocks included.

**Architecture:** `CommonContent` gains an optional `translations` map beside its English fields (no SQL migration: the columns are jsonb). The API writes, checks, previews and delivers every language; the Account's common email page gets the language tools a Workspace's email page already has (ADR 0119), reusing `apps/editor/src/languages.ts` and `pages/language-switcher.tsx`.

**Tech Stack:** Zod contract (`packages/contract`), Hono API with Vitest through `apps/api/test/harness.ts`, React editor with Playwright (`apps/editor/e2e`, a real mouse via `mouseClick`).

**Spec:** `docs/superpowers/specs/2026-11-23-common-email-languages-design.md`. Read it first; it binds where this plan is silent. Background: `docs/adr/0119-languages-are-back-in-the-editor-on-an-english-base.md`, `docs/superpowers/specs/2026-11-19-email-languages-design.md`.

## Global Constraints

- The editor's word is "language", by name (`languageName`), never "locale" or a code. "locale" stays in code, routes and developer messages.
- Help text goes in an ⓘ tooltip (`InfoTip`) beside its subject, never an inline paragraph.
- Use `GLOSSARY.md` terms; `pnpm run glossary` enforces the banned ones.
- Test first: every behaviour change has a test that was run and seen to fail before the code. API tests go through `apps/api/test/harness.ts` only; browser tests drive a real mouse.
- An email with no other language must store, hash, publish and deliver exactly as today: `translations` is absent, never `{}`, and no locale entry is ever empty.
- A locale key in `translations` is never `en-US`, and is one `isLanguage` accepts.
- Edit files with the edit tool, never `sed -i`, `perl -i` or a script. Check a command's exit code directly, not through a pipe.
- `pnpm check` must pass before each commit. One commit per task, its message a plain sentence saying what is now true, ending `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. **Delivery to an English-only Account is unchanged.** A common email with no `translations`, published and delivered: the copy's draft paths, the Workspace's bundle hash and the "no changes" answer are what they are on `main`.
2. **Delivery never loses a language the Account wrote.** Publish with French, deliver to a `common` copy and to an `own` copy; then publish a second revision that changes only the English.
3. **A French text whose English was emptied** fails the Account's publish with `missing_default_locale`, and nothing is delivered.
4. **A design save that removes or re-keys a block** (duplicate, move into a Box) prunes that slot's translations and reports them in `removedSlots`; the designer's next save doesn't resurrect or lose French.
5. **Locked text on an `own` copy**: whatever the Workspace had in a Locked slot, in any locale, is replaced by the Account's, per language.

---

### Task 1: Contract and storage of translations

**Files:**
- Modify: `packages/contract/src/common-templates.ts`, `packages/contract/src/locale.ts`, `packages/contract/src/routes.ts`, `packages/contract/src/template.ts` (`CommonCopy`)
- Modify: `apps/editor/src/languages.ts` (re-export `isLanguage` from the contract)
- Modify: `apps/api/src/common-templates.ts` (`setCommonText`, `setCommonDesign`, `commonDraftOf`), `apps/api/src/routes/common-templates.ts`, `apps/api/src/account-audit.ts`
- Test: `apps/api/test/common-languages.test.ts` (new)

**Interfaces:**
- Produces, in the contract:
  - `isLanguage(locale: string): boolean` in `locale.ts`, moved from the editor unchanged (rejects `en-US`, `en`, non-canonical aliases, codes nothing names).
  - `CommonTranslation = z.object({ subject: z.string().optional(), preheader: z.string().optional(), texts: z.record(z.string(), z.string()) })`.
  - `CommonContent.translations: z.record(Locale, CommonTranslation).optional()`.
  - Routes: `PUT` and `DELETE /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}/{locale}` (body `{ value }` on PUT, answers as the routes without a locale do), `DELETE /v1/accounts/{accountId}/common-templates/{id}/languages/{locale}` (204; removes the locale's whole entry from the draft).
  - `CommonCopy.languages: string[]`: the languages besides English of the Account's newest published revision (filled in Task 3; `[]` until then).
- A text written for a slot is stored under `translations[locale].texts[slot]`, or `.subject` / `.preheader` for those two slots. An empty value deletes it; an entry left with nothing is dropped; `translations` left empty is dropped.
- `en-US` or a locale `isLanguage` refuses in the path: 400 `invalid_request`.
- A design save prunes `translations[*].texts` for slots the design no longer has, and lists each as `templates/{key}/slots/{slot}/{locale}` in `removedSlots`, beside the English ones.
- A Starter made from a common email (`commonDraftOf`) has no `translations`.
- The Account's Audit log says the language by name, as the Workspace's does (`languageName`): "… (French)".

- [ ] **Step 1: Write the failing tests** in `apps/api/test/common-languages.test.ts`: writing a French block text, subject and preview text and reading them back in the draft; emptying one drops it, and the last one drops `translations`; `en-US`, `en` and `fre` in the path are refused with 400; a design save that removes a block lists its French path in `removedSlots` and the draft no longer has it; `DELETE …/languages/fr` removes all of French and leaves German; a common email that never had another language has no `translations` key in `draft` and its canonical JSON equals the one from a run without this feature (assert the stored object's keys); a Starter made from a common email with French has none; the Account's Audit log entry for a French write ends "(French)".
- [ ] **Step 2: Run them, see them fail** (`pnpm vitest run --project api apps/api/test/common-languages.test.ts`), each for the missing route or field.
- [ ] **Step 3: Implement** the contract additions and the API writes.
- [ ] **Step 4: Run** the new file, `apps/api/test/common-templates.test.ts` and `pnpm check`. If `apps/api/test/golden` or an OpenAPI snapshot moves, read the diff: only the added routes and fields may appear.
- [ ] **Step 5: Commit.**

### Task 2: Every language is checked, previewed and compared

**Files:**
- Modify: `apps/api/src/preview.ts` (`previewStarterContent`), `apps/api/src/common-templates.ts` (preview, test, `previewCommonVersion`, publish), `apps/api/src/common-changes.ts`, `apps/api/src/common-details.ts` (`textsUsingRemovedDetails`, `withLockedDetails`), `apps/api/src/account-fields.ts` (`contentReads`), the contract's preview/test request bodies
- Test: `apps/api/test/common-languages.test.ts`

**Interfaces:**
- Consumes: Task 1's `translations`.
- Produces: `locale?: Locale` on the common email's `preview` and `test` request bodies and on a copy's Compare (`previewCommonVersion`); each renders that language, falling back to English text by text.
- `previewStarterContent` builds the draft template's slots for every language whichever it renders, so the checks the Account's publish runs see them all.
- `commonChanges` reports a text changed in another language as its own change, naming the language (`languageName`).

- [ ] **Step 1: Write the failing tests:** preview and Send test in French render the French subject and block text, and the English for a block French lacks; publishing a draft whose block has French and whose English was emptied is refused with `missing_default_locale` and no delivery is queued (the copies keep the earlier revision); a detail (schema property) that only a French text reads can't be removed, and the refusal names French; an Account field only a French text reads likewise; `commonChanges` between two revisions that differ only in a French text lists that change with "French".
- [ ] **Step 2: Run them, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the file, `common-templates.test.ts`, `pnpm check`.
- [ ] **Step 5: Commit.**

### Task 3: Delivery and Locked blocks carry every language

**Files:**
- Modify: `apps/api/src/common-templates.ts` (`copySource`, `writeCopy`, `writeLockedElements`, `withCommonCopies`), `apps/api/src/locked-elements.ts` (`LockedElements.texts`, `lockedElementsOf`, `lockedTemplate`)
- Test: `apps/api/test/common-languages.test.ts`, `apps/reference-app/test/reference-app.test.ts`

**Interfaces:**
- Consumes: Task 1's `translations`, Task 2's all-language compile.
- Produces: a `common` copy's drafts hold the revision's text at each locale path, and nothing else under the email's key; `LockedElements.texts` is slot → locale → text; an `own` copy's Locked slots hold the Account's text in each language and nothing else in any locale; `CommonCopy.languages` is filled.

- [ ] **Step 1: Write the failing tests** (the five Review Focus lines above are the list): English-only delivery compared with `main`'s behaviour by asserting the copy's draft paths are exactly the en-US ones and that a second publish with nothing changed answers `no_changes`; French delivered to a `common` copy (the SDK renders `locale: "fr"` in French, a block without French in English); a second revision changing only English keeps the French; an `own` copy gets the Account's French in its Locked block at its next publish and loses what it had there; "Use theirs" replaces a Workspace's own German and brings the Account's French; `CommonCopy.languages` lists `["fr"]`; the reference app's French guest gets the common email in French once the Account wrote it (rewrite the assertion at `reference-app.test.ts:140` and seed the French there).
- [ ] **Step 2: Run them, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm vitest run --project api`, `--project reference-app`, `pnpm check`, then `pnpm test:pg` (needs Docker).
- [ ] **Step 5: Commit.**

### Task 4: The Account's common email page

**Files:**
- Modify: `apps/editor/src/pages/common-email-page.tsx`, `apps/editor/src/router.tsx` (the Account's common email route takes `language`), `apps/editor/src/languages.ts` (anything `stillInEnglish` / `emailLanguages` needs to read a common email's content), `apps/editor/src/data.ts` (the new calls)
- Test: `apps/editor/e2e/common-languages.spec.ts` (new), helpers in `apps/editor/e2e/ui.ts`

**Interfaces:**
- Consumes: Task 1's routes, Task 2's `locale` on preview and test.
- Produces, on the Account's common email page, what ADR 0119 gave a Workspace's email page (`apps/editor/src/pages/template-page.tsx` is the model): `?language=` checked with `isLanguage`; "Add a language…" in the email's ⋯ menu; `LanguageSwitcher` beside Desktop / Mobile / Inbox once the email has a second language, with the count of texts still in English and "Remove French…" (calls `DELETE …/languages/fr` after `RemoveLanguageDialog`); the designer given the locale, with "In English" marks; subject and preview text showing the English as placeholder, and read-only with the English-first reason in an ⓘ when English lacks them; the preview and Send test in the language open; checks that name the language.

- [ ] **Step 1: Write the failing browser tests** in `common-languages.spec.ts`, each driving the page with a real mouse: a language is added from the ⋯ menu and a block, the subject and the preview text are written in French beside the English, which stays; a language added and left without a word leaves nothing; `?language=fre` opens the English; the canvas marks what is still in English and the switcher counts it; "Remove French…" removes it after asking; Send test in French sends the French; publishing delivers it, and the Workspace's copy opened by a Manager shows the switcher with French and its French text.
- [ ] **Step 2: Run them, see them fail** (`pnpm exec playwright test e2e/common-languages.spec.ts --reporter=line` from `apps/editor`).
- [ ] **Step 3: Implement**, reusing `LanguageSwitcher`, `AddLanguageDialog`, `RemoveLanguageDialog`, `languageName`, `findLanguages`, `stillInEnglish`.
- [ ] **Step 4: Run** the new spec, every spec whose name starts with `common`, `languages.spec.ts`, and `pnpm check`.
- [ ] **Step 5: Commit.**

### Task 5: A Workspace's copy

**Files:**
- Modify: `apps/editor/src/pages/template-page.tsx`, `apps/editor/src/languages.ts` (`COMMON_IN_ENGLISH`), `apps/editor/src/pages/common-copy.tsx`, `apps/editor/src/pages/email-details.tsx`
- Test: `apps/editor/e2e/languages.spec.ts`, `apps/editor/e2e/common-languages.spec.ts`

**Interfaces:**
- Consumes: `CommonCopy.languages` (Task 3).
- Produces: on a copy, "Add a language…" disabled with the reason "{Account} writes this email's languages." (the Account's name, in its ⓘ or hint as today); "Remove {language}…" not offered for a language in `CommonCopy.languages`; the go-back dialog's "Its French text goes too" line only for a language the copy has and the Account's email doesn't.

- [ ] **Step 1: Rewrite the tests that change on purpose** in `languages.spec.ts` (the "can't take a language yet" reason, the "goes too" case, the Locked block now in the Account's French) and add: a Manager changes an unlocked French text on a copy, the bar says the copy is the Workspace's own, and going back restores the Account's French.
- [ ] **Step 2: Run them, see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `languages.spec.ts`, `common-languages.spec.ts`, every `common*` and `locked*` spec, `pnpm check`.
- [ ] **Step 5: Commit.**

### Task 6: Words

**Files:**
- Create: `docs/adr/0122-the-account-writes-a-common-emails-languages.md`
- Modify: `docs/adr/0119-…md` ("Still in English"), `GLOSSARY.md` (Common Template, Locked Element, Language), `docs/architecture.md`, `docs/developers.md` and `README.md` where they describe the common email routes, `apps/site/src/pages/features.ts` (the Languages point: common emails too) with `apps/site/test/site.test.ts`

- [ ] **Step 1:** Write the ADR (decision, options considered from the spec, consequences: Account Saved sections and Starters stay English; an `own` copy gets Locked text at its next publish).
- [ ] **Step 2:** Update the documents and the site's point, with a site test that fails first.
- [ ] **Step 3:** `pnpm check`, commit.
