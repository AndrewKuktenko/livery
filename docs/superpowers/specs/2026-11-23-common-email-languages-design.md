# Common emails in several languages: design

Date: 2026-11-23. Follows `2026-11-19-email-languages-design.md` and ADR 0119, which left common
emails, Locked blocks and an Account's Saved sections in English only.

## Intent

An Account designs a common email once and every Workspace sends it. Since ADR 0119 a Workspace
can write its own emails in several languages, but a common email reaches a French guest in
English (`apps/reference-app/test/reference-app.test.ts:140` pins exactly that). A platform with
customers in more than one language needs its common emails, and above all the wording it locks,
in those languages too.

**The owner's decision (2026-11-23): the Account writes a common email's other languages, once,
and every Workspace gets them with the email, as it gets the English. A Workspace can't add a
language of its own to its copy.**

## Goals

- In the Account area, a common email has "Add a language…", the language switcher, the
  "In English" marks and the count, as a Workspace's own email has (ADR 0119), with the same
  rules: English is the base, quiet until used, English first, by name and never by code.
- Publishing a common email delivers every language it has to each Workspace's copy, and a
  Locked block is the Account's words in each of them.
- A Workspace sees its copy in those languages, sends tests and sends to recipients in them, and
  can change the unlocked text of a language the email has, exactly as it can change the English.
- Preview, Send test and "what changed" in the Account area work in the language open.

## Non-goals

- A Workspace adding a language the Account didn't write (the owner's decision).
- An Account's Saved sections in other languages. Their storage already keeps text per locale,
  but their page and their placing into a common email are English only; that is the next step,
  on its own. Until then a synced Account section inside a common email stays English in every
  language and is neither marked nor counted, as a synced section's text is today.
- Starters ("Starting templates") made from a common email: they keep the English only.
- A main language per Account or Workspace. English stays the base.
- Machine translation.

## Anti-goals

- Delivery must never silently lose text: today `writeCopy` and `writeLockedElements` delete
  every locale under the email's key and write back English. After this change they write every
  language the Account's revision has.
- A French reader must never get a Locked block in English when the Account wrote it in French
  (from the copy's next publish, where the Workspace made the copy its own).
- No change to what an Account with English-only common emails stores, publishes or delivers:
  their content, hashes and "no changes" answers stay byte for byte what they are.

## Approaches

1. **A `translations` map beside the English (chosen).** `CommonContent` gains an optional
   `translations: { [locale]: { subject?, preheader?, texts: { [slot]: text } } }`. `subject`,
   `preheader` and `texts` stay the English. Additive: no SQL migration (the columns are jsonb),
   Starters and every reader of the English are untouched, and an email with no other language
   has no `translations` key at all, so canonical JSON and hashes don't move.
2. **Text per locale everywhere, as Saved sections have** (`texts: slot → locale → text`,
   `subject` and `preheader` as locale maps). One shape for all text, but it changes
   `StarterContent`, every reader and every stored row, and needs a data migration of two jsonb
   columns with the delivery worker running.
3. **Rows instead of JSON** (an Account-level `slot_overrides`). The most uniform with a
   Workspace's email and the largest change: drafts, publish, revisions, changes and delivery all
   read the JSON today.

Chosen: 1, for the anti-goal "nothing changes for English-only Accounts" and because it needs no
migration.

## What is decided

**Storage and contract**

- `CommonContent.translations` as above, keyed by a locale that is not en-US (`isLanguage`'s rule,
  moved to or mirrored in the contract so the API can check it). A locale's entry with nothing in
  it is dropped. A text in `translations` for a slot the design no longer has is pruned where the
  English one is (`setCommonDesign`).
- Writing: `PUT` and `DELETE /v1/accounts/{accountId}/common-templates/{id}/texts/{slot}/{locale}`
  beside the routes without a locale, which keep writing the English. The locale is in the path,
  as on a Workspace's Slot route, so the Account's Audit log can name the language. `subject`
  and `preheader` go the same way.
- English first, as on a Workspace's email (ADR 0119): the editor won't start a text in another
  language that English lacks, and nothing refuses emptying an English text. The Account's
  publish holds it instead: publishing compiles the draft with **every** language
  (`previewStarterContent` loads them all, whichever it renders), so a text another language has
  and English lacks fails the Account's publish with `missing_default_locale`, in the editor's
  words, and never reaches a copy. (Builder check: a refusal at write time would break the
  designer's save, which writes a new block's other languages before its English.)
- `preview`, `test` and a copy's Compare (`previewCommonVersion`) take an optional `locale` and
  render that language, falling back to English text by text.
- A design save answers the translations it pruned as their own paths (`removedSlots`), so the
  designer knows they are gone.
- Everything that reads a common email's texts reads every language's: the checks before a
  detail or an Account field is removed (`textsUsingRemovedDetails`, `withLockedDetails`,
  `contentReads`), each naming the language where it reports.
- A Starter made from a common email takes the English only (`commonDraftOf` strips
  `translations`).
- Removing a language: one call removes that locale's entry from the draft
  (`DELETE …/languages/{locale}`); it reaches the copies at the next publish.

**Delivery**

- `copySource` writes each language's subject, preview text and block texts at its own locale
  path, beside the English. `writeCopy` still resets every draft path under the email's key to
  that target, so a `common` copy ends up with exactly the Account's languages.
- "Use theirs" and "Go back to the Account's email" do the same, as today: the copy becomes the
  Account's in every language. The dialog's "Its French text goes too" line stays for a language
  the Workspace has and the Account doesn't, and is dropped for one the Account has.
- Locked blocks: `LockedElements.texts` becomes per locale. `lockedTemplate` puts the Account's
  text for each language it has (not English alone), and `writeLockedElements` writes each on an
  `own` copy. The API still refuses a Workspace's write to a Locked slot in any locale.
- `commonChanges` (what a revision changed) compares each language's text, and names the
  language by name.

**A Workspace's copy**

- It shows the languages the Account's email has, through the same switcher, because they are
  now text that exists on the copy.
- Unlocked text in a language the email has can be changed by the Workspace; as with English,
  that makes the copy the Workspace's own version, with the bar that offers to go back.
- "Add a language…" stays disabled on a copy, with the reason reworded: "{Account} writes this
  email's languages." "Remove French…" is not offered on a copy for a language the Account's
  email has (its Locked text can't be removed, so a removal would stop midway). For both, a copy
  knows the Account's languages: `CommonCopy` gains `languages`.
- Through the API a Workspace can still write any locale on its copy, as it can today; that text
  is the Workspace's own and goes when it takes the Account's version.
- A copy the Workspace made its own gets the Account's Locked text, in every language, written
  into its drafts at delivery and live at its next publish, as its English Locked text is today
  (ADR 0067). On such a copy a Locked slot's text in every locale is the Account's: what was
  there is replaced.

**The Account area's common email page**

- `?language=` on the Account's common email route, checked with `isLanguage`.
- "Add a language…" in the email's menu; the switcher beside Desktop / Mobile / Inbox once the
  email has a second language, with the count of texts still in English; "Remove French…".
- The designer gets the locale; "In English" marks as on a Workspace's email; subject and preview
  text show the English as placeholder; English first as on a Workspace's email.
- Send test and the preview use the language open.
- Checks name the language ("French: …"), as on a Workspace's email.

## Left to the builder

- Where `isLanguage` lives so that API and editor share it.
- Whether the common email page reuses `LanguageSwitcher`, `AddLanguageDialog` and
  `RemoveLanguageDialog` as they are (expected) or needs them generalised.
- The exact shape of the refusal bodies and the audit summaries, following their neighbours.
- How `commonChanges` words a change in another language, following `inItsLanguage`.

## Tests that change on purpose

- `apps/editor/e2e/languages.spec.ts`: "a copy of a common email can't take a language yet"
  (the reason's words), the "Its French text goes too" case, and "a Locked block in another
  language" (now the Account's French where it wrote one).
- `apps/reference-app/test/reference-app.test.ts:140`: a French guest receives the common email
  in French once the Account wrote it.
- `apps/api/test/common-templates.test.ts` around 1457: en-US only becomes every language.

## Risks

- Delivery is the dangerous part: a mistake in `copySource` / `writeCopy` /
  `writeLockedElements` loses or duplicates text in every Workspace of an Account at once. It
  gets its tests first, through the API and the real worker path, with an English-only Account
  compared byte for byte before and after.
- Fan-out cost grows with languages × Workspaces.
- An Account that empties an English text whose French exists: refused at the API (above), so
  the copies' publish can't fail on it.
