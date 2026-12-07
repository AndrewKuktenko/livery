# Email languages in the editor: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person adds a language to one of a Workspace's own emails and writes, previews and sends it in that language, in the editor, on an English base.

**Architecture:** Storage, the per-locale Slot routes, compile, the bundle and the SDK already hold text per locale. The editor is pinned to en-US at `apps/editor/src/pages/template-page.tsx` (`const locale = DEFAULT_LOCALE`) and already threads `locale` through the fields, the designer, the preview and Send test. This plan un-pins it behind a `?language=` search param, adds the language UI (dialog, switcher, mark, count, removal), and adds one API field (`locale` on the recipients send).

**Tech Stack:** TypeScript, React (TanStack Router and Query), Hono + Zod contract, Playwright e2e (`apps/editor/e2e`), Vitest API tests (`apps/api/test`, Seam 1).

**Spec:** `docs/superpowers/specs/2026-11-19-email-languages-design.md`

## Global Constraints

- English (en-US, `DEFAULT_LOCALE`) stays the base: the locale chain is unchanged, and every text needs an English value.
- An email with one language shows no language control and no language word. "Add a language…" in the ⋯ menu is the only entry.
- The editor's word is "language", by name ("French", "French (Canada)"); never "locale", never a bare code, outside developer details. `apps/editor/e2e/plain-words.ts` keeps banning "locale".
- Nothing is stored about which languages an email has: it is derived from the text that exists (its own Slots' locales and its synced Saved sections' locales). A language just added lives in the address until its first text is saved.
- Adding or removing a language changes drafts only; it goes live on publish.
- Not in this change: common emails, Account sections, Locked blocks in other languages, a main language per Workspace, out-of-date tracking, automatic translation, right-to-left languages, the list of emails, the history compare.
- Test through the seams: the API at `apps/api/test/harness.ts`; the editor through Playwright with a real mouse and keyboard. No editor unit tests exist; don't add a new test project.
- Help text goes in ⓘ tooltips (`InfoTip`); a disabled action says why.
- Commands: `pnpm vitest run --project api <file>`; in `apps/editor`, `pnpm exec playwright test e2e/<file>`; `pnpm run lint && pnpm run typecheck && pnpm run glossary`. Full `pnpm check`, `pnpm test:e2e` and `pnpm test:pg` only before a push.

## Review Focus

1. A language added and then left (no text written): no stored trace, no switcher after leaving, nothing in the bundle.
2. A block added while French is open: its starting text is English's, French shows it "In English", and publishing with the English starter text still warns as it does today.
3. An email whose only French is in a synced Saved section: the switcher shows, the body reads "In English", "Remove French…" is not offered.
4. A French preview text where the English one is empty can't be written in the editor; clearing an English text that French has is explained in plain words by the check.
5. Undo after switching language: the history is cleared on a switch (designer.tsx), so Undo never changes text in a language that isn't shown.

---

### Task 1: The send to recipients takes a language (API)

**Files:**
- Modify: `packages/contract/src/sending.ts` (`RecipientsSendRequest`), `apps/api/src/routes/sending.ts`
- Modify: `apps/api/src/audit-summary.ts` (language names for codes)
- Test: `apps/api/test/` (the file that covers `POST /v1/templates/{key}/send`; the audit summary's test file)
- Regenerate if the contract's OpenAPI or golden files move (read the diff first).

**Interfaces:**
- Produces: `RecipientsSendRequest = { recipients: [{ to, data }], locale?: Locale }`; the API passes `locale` to `sending.send`. Audit sentences say `(French)` where they said `(fr)`, through `Intl.DisplayNames(["en"], { type: "language" })` with the code as the fallback.

- [ ] Write the failing API test: an email with `subject` in `fr`, sent with `locale: "fr"`, goes out with the French subject; without `locale`, the English. An unknown `locale` shape is a 400.
- [ ] Run it: FAIL (the request refuses `locale`, strict object).
- [ ] Add `locale: Locale.optional()` and pass it through.
- [ ] Run it: PASS. Run the API project's tests that touch sending and the OpenAPI snapshot.
- [ ] Write the failing audit test: a French subject's write reads "…'s subject (French)". Make it pass.
- [ ] Commit.

### Task 2: Open an email in a language, and write its fields in it

**Files:**
- Create: `apps/editor/src/languages.ts`: `languageName(locale)`, `COMMON_LANGUAGES`, `findLanguages(query, exclude)`, `hasWords(source)`, `emailLanguages(...)`, `stillInEnglish(...)` (pure; moved and extended from `apps/editor/src/locales.ts`, which re-exports or is replaced).
- Create: `apps/editor/src/pages/language-switcher.tsx`: `LanguageSwitcher`, `AddLanguageDialog`.
- Modify: `apps/editor/src/router.tsx` (the email route's `validateSearch` gains `language`, a `Locale` other than en-US; anything else is dropped), `apps/editor/src/pages/template-page.tsx` (read it; key `SlotsEditor` by locale; fields), `apps/editor/src/pages/email-details.tsx` (`EmailMenu`: "Add a language…"), `apps/editor/src/pages/template-body.tsx` and `apps/editor/src/designer/designer.tsx` (a `toolbarEnd` slot after the view buttons), `apps/editor/src/pages/plain-text.tsx`.
- Test: Create `apps/editor/e2e/languages.spec.ts`; add `pickLanguage`, `addLanguage` helpers to `apps/editor/e2e/ui.ts`.

**Interfaces:**
- Produces: `TemplateFocus & { language?: string }` on the route; `BodyDesigner` prop `toolbarEnd?: ReactNode`; `emailLanguages({ slots, sectionLocales, open }): string[]` (en-US first, then by name, `open` included); the switcher is rendered only when that list has more than one entry.
- `SlotField` in a language other than English: no prefill (`startFrom` unset), the English as placeholder, an identical value is saved; a preview text or "More text" field whose English is empty is disabled with "Write the English first" in its ⓘ. `PlainTextPart` in another language: the generated text, read-only.

- [ ] Write the failing e2e: a one-language email shows no "Language" control and no language word; ⋯ › "Add a language…" opens a dialog; searching "fren" and picking French puts `?language=fr` in the address and shows "Language: French"; the subject shows the English as placeholder; typing a French subject saves it under `fr` (read back through the API) and leaves the English as it was; reloading keeps French; picking English drops the parameter; leaving without writing anything leaves no switcher.
- [ ] Run it: FAIL (no menu item).
- [ ] Build `languages.ts`, the dialog, the switcher, the route param, the un-pin, the field rules.
- [ ] Run it: PASS. Run `editing.spec.ts` and `designer.spec.ts` to see what the un-pin changes (their English-only assertions are rewritten in Task 6; note which fail and why).
- [ ] Add the e2e for the English-first rule (French preview text disabled until English has one) and the read-only text version. FAIL, then PASS.
- [ ] Commit.

### Task 3: The canvas says what is still in English, and the switcher counts it

**Files:**
- Modify: `apps/editor/src/designer/tree.tsx` (the "In English" mark on a text or button whose counted text has no value in the open language), `apps/editor/src/designer/model.ts` (a helper the mark and the count share, if it belongs with `textIn`), `apps/editor/src/pages/language-switcher.tsx` (the count), `apps/editor/src/pages/template-body.tsx` (hands the switcher the designer's current texts).
- Test: `apps/editor/e2e/languages.spec.ts`

**Interfaces:**
- Consumes: `hasWords`, `stillInEnglish` from Task 2.
- Produces: `stillInEnglish({ slots, design, texts, locale, locked, synced }): { fields: string[]; blocks: string[] }`. Counted: subject, preheader where English has one, and each `text`/`button` Element's text where the English `hasWords`. Never counted: image descriptions, HTML blocks, Locked blocks, a synced section's Elements.

- [ ] Write the failing e2e: in French, a text block not written shows "In English" and the switcher's French row says "3 texts still in English" (the fixture's number); writing one block with the mouse and keyboard removes its mark and lowers the count; a block whose text is only a field has no mark; in English no mark shows anywhere; a block added in French gets English starter text and reads "In English"; Desktop, Mobile and Inbox views show the French; Send test sends the French (dev outbox).
- [ ] Run: FAIL. Implement. Run: PASS.
- [ ] Commit.

### Task 4: Remove a language; Send in a language; checks in plain words

**Files:**
- Modify: `apps/editor/src/pages/language-switcher.tsx` ("Remove French…" with its confirmation; one `DELETE /v1/templates/{key}/slots/{slot}/{locale}` per own value), `apps/editor/src/pages/email-send.tsx` (a "Language" choice when the email has more than one), `apps/editor/src/pages/check-list.tsx` and `apps/editor/src/pages/ready-to-send.tsx` (a check about another language names it in words; `missing_default_locale` in plain words).
- Test: `apps/editor/e2e/languages.spec.ts`

**Interfaces:**
- Consumes: Task 1's `locale` on the send.
- Produces: check wording `French: …` for a check whose `locale` isn't the open one; "This text has French and no English. Write the English, or remove the French."

- [ ] Write the failing e2e: "Remove French…" confirms, then the email opens in English with no switcher, the API has no `fr` values among drafts, and Discard changes brings them back; the Send dialog offers Language only with two languages and sends the French; clearing an English text that French has shows the plain-words check and holds publishing back.
- [ ] Run: FAIL. Implement. Run: PASS.
- [ ] Commit.

### Task 5: Saved sections and copies of common emails

**Files:**
- Modify: `apps/editor/src/pages/section-page.tsx` (its route's `language` param in `router.tsx`, the switcher and "Add a language…" on the section page), `apps/editor/src/pages/template-page.tsx` / `language-switcher.tsx` (an email's languages include its synced sections'; "Remove French…" only with own French, naming a section that keeps it), `apps/editor/src/pages/email-details.tsx` ("Add a language…" disabled on a copy of a common email: "Common emails are in English only for now."), `apps/editor/src/pages/common-copy.tsx` (taking the Account's version says other languages' text is replaced, when the copy has any).
- Test: `apps/editor/e2e/languages.spec.ts`

- [ ] Write the failing e2e: a synced footer written in French on the section page; an email holding it, with no French of its own, shows the switcher, its body "In English" and the footer in French, and no "Remove French…"; a copy of a common email has "Add a language…" disabled with the reason; a copy with French written through the API shows the switcher.
- [ ] Run: FAIL. Implement. Run: PASS.
- [ ] Commit.

### Task 6: The English-only tests, the words and the record

**Files:**
- Modify: `apps/editor/e2e/editing.spec.ts` (~216), `designer.spec.ts` (~1473), `stayline-designer.spec.ts` (~175), `smoke.spec.ts` (~184), `developer-details.spec.ts` (~216): an email with one language still shows no language word; one with French from the API shows the switcher and edits English without touching the French.
- Modify: comments that say "English only" (`template-page.tsx`, `properties.tsx`, `locales.ts`, `version-diff.tsx`, `audit-summary.ts`).
- Modify: `apps/site/src/pages/features.ts` ("Locales" point), `apps/site/test/site.test.ts`, `README.md`, `docs/developers.md`, `docs/architecture.md` (new files), `GLOSSARY.md` (the editor says "language").
- Create: `docs/adr/0119-languages-are-back-in-the-editor-on-an-english-base.md`

- [ ] Rewrite the specs; run the five files: PASS.
- [ ] Site test first ("write each language in the editor"), then the copy. `pnpm vitest run --project site`: PASS.
- [ ] `pnpm run lint && pnpm run typecheck && pnpm run glossary`: exit 0.
- [ ] Commit.
