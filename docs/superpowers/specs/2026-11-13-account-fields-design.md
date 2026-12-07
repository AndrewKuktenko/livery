# Fields: the Account's own, and one word for them all

Date: 2026-11-13. Status: design, for approval. Builds on the `remove-embed` branch (main + common emails' own details, ADR 0105 there; embedded editor removed).

## Intent

A platform such as Elevated Living (EL) sends its emails from its own app with values for each recipient. EL's admin wants every client (building) to be able to use the same values in their emails, with the same keys, whoever made the email. Example: `move_out_date` in any email of any building. Today each email defines its own values ("details"); a building's own email may name one "Move out" (key `moveOut`) and EL's app, which sends `move_out_date`, wouldn't fill it. Keys come from names, so `move_out_date` can't be had at all.

The user also chose one word for these values everywhere: **fields**, not "details". Research (Mailchimp "audience fields", ActiveCampaign "custom fields") backs "fields" as the plain, non-technical word; "merge tag", "token", "property", "attribute", "variable" are jargon or developer words.

## Goals

1. **The Account's fields.** An Account's Owners and Admins define fields once, at Account › Fields: a name ("Move-out date"), a type (text, number, date, link, as an email's fields today), an example ("2027-01-31"), and a key the admin may type (`move_out_date`) or take from the name.
2. **Every email inherits them** (approach B, chosen). In every email of every Workspace of the Account, common emails included:
   - "Insert a field" offers them in their own group, named after the Account ("Elevated Living's fields");
   - the email's ⋯ › Fields lists them, marked as the Account's, not editable or removable there;
   - previews, test sends and publish checks use the Account's example;
   - the app may send them with any email; an email that doesn't use one ignores it.
3. **One source of truth.** Renaming a field or changing its example or type in Account › Fields applies to every email at once (chips, menus, previews). The key never changes once the field exists (the app depends on it).
4. **"Fields" everywhere** a person sees it:
   - "Insert a detail" → **Insert a field**; its menu groups: **This email's fields · Elevated Living's fields · Your workspace's fields**; "Add a detail…" → **Add a field…**;
   - an email's ⋯ › Details → **⋯ › Fields** (dialog title "Fields");
   - Settings › Details → **Settings › Fields** (the Workspace's name, address and the Account-added ones like App name, filled in per Workspace);
   - help text, tooltips, publish review wording ("Field “Resident name”"), errors, empty states, docs for managers.
   Developer docs keep "variable", "schema", "sample" and "key".

## Non-goals

- Values stored per recipient in Livery (contact profiles, audiences): Livery has no contact store; values still come from the app with each email.
- Changing how Workspace fields (name, address, App name: one value per Workspace) work, beyond their name.
- Account fields for a subset of Workspaces: they belong to the whole Account.

## Anti-goals

- An email that silently stops working: removing or retyping an Account field still used by an email must be refused or clearly handled, never break a publish later.
- Two meanings for one key: an email's own field and an Account field with the same key.
- Managers seeing keys, Liquid or schema words.

## Approaches considered

- **A. Copy into the email when inserted.** Each email lists exactly what it uses, but renames and example changes must be pushed into every copy, and copies drift.
- **B. Every email inherits them (chosen).** One definition on the Account; every email's fields are its own plus the Account's. Matches "every client has the same fields with the same keys".
- **C. Like Workspace fields (a value per Workspace).** Wrong for per-recipient values like a move-out date.

## How it works (decided)

- **Storage:** the Account's fields live on the Account (an `accountIsolation` table, `withAccount()`), each with key, name, type, example and order. Writes by Owners and Admins only; recorded in the Account's activity.
- **An email's fields = its own + the Account's.** Wherever an email's schema and sample are read for people or for checks (editor menus and chips, preview, test send, publish checks, Compare), the Account's fields are added. What the published bundle and SDK see includes them as optional properties, so the SDK's types and the app's sends know them.
- **Keys:** the admin may type a key (letters, digits, underscore; starts with a letter); otherwise it comes from the name as today. Unique across the Account's fields, and no email's own field may use an Account key: adding an Account field whose key an email already uses is refused, naming the emails; adding an email field with an Account key is refused ("Elevated Living already has a field called …, use that one").
- **Changes:** renaming and changing the example apply everywhere at once. Changing the type is allowed only while no email uses the field. Removing is refused while any email (draft or live, any Workspace, common emails included) uses it, listing them; when nothing uses it, it's removed.
- **Common emails:** the Account's designer offers the Account's fields like any email.
- **Glossary / ADR:** GLOSSARY "Detail" becomes **Field** (an email's own), with **Account field** (sent by the app, defined on the Account) and **Workspace field** (a value per Workspace: name, address and the Account-added ones like App name; today's Workspace details); `_Avoid_` lists drop "custom field" and add "detail". A new ADR records the rename (superseding ADR 0100's word) and the Account's fields (approach B and the key rules).

### One Account › Fields page, two sections (the user's decision)

Account › Fields holds both kinds of field the Account defines, with the difference spelled out:

- **"Sent by your app with each email"**: the new Account fields (Move-out date, Resident name): name, type, example, key.
- **"Filled in by each workspace"**: today's Account-added Workspace fields (`account_detail_fields`: App name, Office hours), moved here from Settings › Details' "Add a field". Each Workspace still fills in its values on Settings › Fields; there it no longer adds fields, it links to Account › Fields for Owners and Admins.

In an email's Insert a field menu, App name stays under *Your workspace's fields* (its value is the Workspace's); Move-out date is under *Elevated Living's fields*.

### Calls made after the builder check (marked: my call, not the user's)

- **Emails defined in code** (`livery push`, `defineTemplate`) inherit the Account's fields like any email. A push whose schema declares an Account key is accepted when the type matches (the Account's field is the one shown), refused only when the type differs, naming the field.
- **What developers see:** the Template API (`GET /v1/templates…`), the MCP's template tools and the email's "Send from your app" snippet list the Account's fields in a separate `accountFields` property, never merged into the email's own schema (so a full PUT of a schema never copies them in). Versions don't snapshot them (as Workspace fields, ADR 0056): editing an Account field makes no email "changed". Publish checks use the Account's examples at publish time.
- **Drift by name:** "Add a field…" whose name matches an Account field's name (ignoring case, spaces and punctuation) offers that Account field instead of making a new one; an email field's key may not be an Account key. Renaming an Account field to a name an email's own field has is allowed (the groups keep them apart).
- **"In use"** (for removing an Account field or changing its type): any email's drafts or live Version in any Workspace, common emails (draft and published revision), Starters (Workspace and Account) and sections (Workspace and Account). An older Version that reads a removed field is not scanned; going back to it is refused by publish checks with a plain message naming the field.
- **Account developer key:** may list, add, edit and remove Account fields through the API (as it already creates Workspaces); Owners and Admins in the editor.

## Constraints

- Repo rules (AGENTS.md): contract first, RLS policy on the new table, Seam 1 tests, `pnpm db:generate` migration, GLOSSARY check, docs and README examples in step.
- Existing emails, keys and app sends keep working unchanged: the rename is words in the UI and docs, not keys or stored data.
- Builds on `remove-embed` (it touches the same editor files).

## Left to the builder

- The Account › Fields page's layout (two sections as above), within the Account area's look; where it sits in the Account nav.
- How "used by" is found (scan of drafts and live content across Workspaces, or an index), as long as removal/type checks are correct.
- Whether code identifiers are renamed (`detail` → `field`) or only user-facing words; prefer user-facing words plus new code, without churning stable internals.
- Order of Account fields in menus (their own order on the Account page).
