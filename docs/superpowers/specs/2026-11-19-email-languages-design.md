# An email can be written in several languages, in the editor

## Why

Livery stores, publishes and sends an email's text per locale: `fr-CA` falls back to `fr`, then to
en-US. But since v3 (spec #50, "English only") the editor shows and edits English alone, so a second
language can only be written through the API or an assistant. Simulated buyers asked "Can I write
the Spanish version in the editor?" (2026-11-17), and the site has to answer "through the API".

The owner asked for languages in the editor (2026-11-18) and decided three things:

- **English stays the base.** Every text needs an English value, and every other language falls
  back to it. A main language per Workspace is not part of this.
- **Quiet until used.** v3 removed the translation UI because it was everywhere and nobody needed
  it. A person who writes in one language must still see no language control.
- **A Workspace's own emails first.** Common emails stay English for now; they are next.

## Goals

- On one of a Workspace's own emails, a person adds a language and writes the subject, the preview
  text and every block's text in it, on the same canvas, without leaving the editor.
- They see, before publishing, exactly what a recipient in that language gets: their text where
  they wrote it, and the English, marked, where they didn't.
- They preview it, send themselves a test and send it to recipients in that language.
- A footer kept as a Saved section can be written in the language too.

## Not in this change

- A main language per Workspace (the chain still ends at en-US).
- Common emails, an Account's Saved sections and Locked blocks in other languages. Their storage
  holds English only, and taking the Account's update replaces a Workspace's text.
- Translating for the person. Nothing is translated automatically.
- Tracking which translations are out of date after the English changes (v2 had this; it is the
  part that put language notes on every screen).
- A different picture, link or layout per language. Blocks, their order, style, images and link
  addresses are shared; only words differ.
- Right-to-left layout. Livery doesn't lay an email out right to left, so the list of languages to
  add doesn't offer Arabic, Hebrew, Persian or Urdu.
- The dashboard's own language: the editor stays in English.
- Languages on the Workspace's list of emails, and in an email's history compare (it keeps showing
  English).

## Would make it a failure

- An email with one language shows any language control or the word "English" anywhere.
- A recipient gets English where the editor showed the person their own language's text, or the
  other way round.
- Adding or removing a language changes what is live before a publish.
- The word "locale", or a code such as `fr-CA` alone, appears outside developer details.

## Approaches

1. **Quiet until used (chosen).** "Add a language…" in the email's ⋯ menu; a switcher beside
   Desktop / Mobile / Inbox once the email has a second language. One-language people see nothing
   new, and the translator writes on the canvas, seeing the email.
2. **Always visible.** A switcher on every email. Easier to find, but it puts a language control in
   front of everyone, which is what v3 removed.
3. **A translation page.** English on the left, the language on the right, row by row. Fast to
   fill in, but a new screen, and the person doesn't see the email they are writing.

The owner chose the first.

## What a person sees

**Adding.** The email's ⋯ menu gains "Add a language…". It opens a small dialog: a search box over
a list of languages by name ("French", "French (Canada)", "German"…), most asked for first; a
language not in the list can be typed as its code. Picking one opens the email in that language.
On a Workspace's copy of a common email the item is there but disabled, and says why: "Common
emails are in English only for now."

**Switching.** Once the email has text in a second language (or one was just added), a
"Language" switcher sits beside the Desktop / Mobile / Inbox views:

```
 [Desktop] [Mobile] [Inbox]        Language: [French ▾]
                                    ├ English
                                    ├ French   2 texts still in English
                                    ├ Add a language…
                                    └ Remove French…
```

Each language other than English says how many of the email's texts (subject, preview text and
each block's text) it still shows in English; none left says nothing. The language being edited is
in the address (`?language=fr`), so a link opens the same language; English has no parameter.

**Writing.** In French, every text on the page is the French one: subject, preview text, the
blocks on the canvas. A text not written in French yet shows the English, with a
small "In English" mark on the canvas block, and as the placeholder in the subject and preview
text fields. Typing replaces it for French only. Clearing a French text goes back to showing the
English. Desktop, Mobile and Inbox views, the publish checks under them and Send test all use the
language being edited.

**The layout is shared.** Adding, moving, styling or deleting a block changes the email in every
language, whichever one is open. A block added while in French gets its starting text in English
(the base every language falls back to), so in French it reads "In English" until written.

**Removing.** "Remove French…" asks first ("French text in this email is removed when you
publish. Recipients in French get the English."), then removes this email's French text as a
draft, like any edit: it goes live on publish and Discard changes brings it back.

**Publishing.** Nothing new to do: publishing an email publishes all its languages, as today. The
review already says "Subject in French". A check about another language than the one open names
it in words ("French: a link goes nowhere"), never by code.

**Sending.** Send test uses the open language. The Send dialog (1 to 50 recipients) gains a
"Language" choice when the email has more than one, starting on the open one.

**Saved sections.** A Workspace's Saved section page gets the same switcher and "Add a
language…", so a synced footer can be written once per language. In an email, a synced section
with no French text shows its English, as blocks do.

**Elsewhere.** The Audit log says "Welcome's subject (French)" where it said "(fr)".

## Rules the builder's questions settled

These four are the designer's calls (2026-11-19), not the owner's words; the owner reads them with
the design.

**English first.** Publishing refuses a text that has another language and no English
(`missing_default_locale`), so the editor never lets one come about quietly:

- Preview text and "More text" fields are optional. Where the English is empty, the same field in
  another language is disabled and says "Write the English first" in its ⓘ.
- The text version can be written by hand in English only. In another language it is always the
  generated one, shown read-only.
- Clearing an English text that another language has written is allowed (it is how a block is
  emptied), and the check that then holds publishing back says it in plain words, with the
  language's name and a way to the block: "This text has French and no English. Write the
  English, or remove the French." No "Slot", no code.

**Which languages an email has.** The languages its own text has, plus the languages of the
Saved sections it keeps in sync, because the published email has those too. So an email whose
synced footer has French shows the switcher, and in French shows its body "In English" and its
footer in French: what a French recipient gets. "Remove French…" removes the email's own French
only; it is offered when the email has French of its own, and its confirmation names a synced
section that keeps its French ("Its section “Footer” stays in French.").

**What counts as "still in English".** The subject, the preview text where English has one, and
each block's text and button label, where the English has words to translate. Not counted and
never marked: a text that is only fields, numbers or punctuation (such as `{{ order.total }}`),
image descriptions, HTML blocks, Locked blocks and a synced section's text (they still fall back
to English, and all but the last two can be written in the language). A text typed the same as
the English counts as written, in fields as on the canvas: in another language a field saves what
is typed even when it equals the English.

**Copies of common emails.** "Add a language…" is disabled on them, with the reason. A copy that
already has another language (written through the API or by an assistant) shows the switcher, so
the page shows what is sent, and its existing languages can be edited as the API allows. Taking
the Account's version replaces every language's text, as it replaces the English; its
confirmation says so when the copy has another language.

## How it is built

The storage, the API routes for one text in one locale, the bundle, the SDK and the assistants'
tools already do all of this; the editor is pinned to en-US at one line of the email page and
threads `locale` through the designer, the fields, the preview and Send test already.

- **The editor** un-pins the email page and the Saved section page, reads the language from the
  address, and adds the dialog, the switcher, the "In English" mark, the count and the removal.
  A language's presence is derived from the text that exists, as the API does; nothing new is
  stored. A language just added lives in the address until its first text is saved.
- **One API change:** `POST /v1/templates/{key}/send` takes an optional `locale`, as Send test
  does.
- **Checks' wording:** messages that carry a locale code say the language's name in the editor.
- **Tests:** the e2e specs that assert the editor is English only are rewritten: a one-language
  email still shows no language word; an email with French shows the switcher. New specs drive the
  dialog, the switcher, writing, the mark and removal with a real mouse, and check the published
  bundle renders the French for `fr` and the English for a text left unwritten.
- **Words:** the features page says languages are written in the editor; README and
  `docs/developers.md` follow; ADR 0119 records that languages are back in the editor on an
  English base, and what stays English. The glossary keeps "Locale chain" for code and says the
  editor's word is "language".

## Left to the builder

- Which languages the list offers first, and its exact wording.
- Whether the "In English" mark is a chip above the block or beside its name, as long as it never
  appears in English and never on an email with one language.
- How the count is worded for one text ("1 text still in English").
- The dialog and switcher follow the dashboard's existing popover, menu and dialog components and
  its Morning light look; help text goes in ⓘ tooltips.
