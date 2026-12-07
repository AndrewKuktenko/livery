# Workspace details are drafts every Slot reads as `workspace.*`

A building manager wants "Call us at [phone]" to show their own number, and an Account with many Workspaces wants one common email to show each Workspace's. So a Workspace has details: its name, address, phone, email and website, plus fields its Account adds (a label and a type: text, phone, email, link, number or date), such as Office hours. Every Slot reads them as `workspace.<key>`, beside ADR 0045's `tenant.*` and `theme.*`, and the editor inserts them from "Insert personal info" under "Your workspace". They're edited on Settings › Details.

**Storage.** The name is the Workspace's own (`workspaces.name`): the Details page renames it, and there's no second name to drift. The other values are rows of `workspace_details` (Workspace, field, value), one per filled-in field. The Account's fields are rows of `account_detail_fields` (`accountIsolation`), keyed from the label (`Office hours` → `officeHours`, numbered when taken). A Workspace's transaction reads its own Account's fields, as ADR 0048 lets it. Managers change the values (`PATCH /v1/details`); the Account's Owners and Admins add and remove fields (`/v1/accounts/{id}/detail-fields`).

**They publish like drafts.** (Amended by ADR 0070: except the name, which isn't a Source path; every publish reads it as it is.) Each filled-in detail is a Source path, `details/{key}`, so a change shows as an unpublished change, is listed in the Publish review as its own part ("Workspace details", `only.details` in a Selected publish, ADR 0047), and reaches recipients with the next publish. A rollback sends the details that Version had; resetting the drafts with it leaves the details as they are, as it does Groups and Tenants. The preview reads them as they are now.

**In the bundle.** Compile writes them to the bundle's top-level `workspace`, the same for every entry, and `@livery/render` passes it as the `workspace` global. As with `tenant` and `theme`, a payload's own top-level `workspace` wins, and the pickers leave Livery's out when the schema declares one.

**A field a Workspace doesn't have prints nothing.** The fixed fields are always in the bundle, empty when not filled in, and compile adds an empty value for every other `workspace.<key>` the emails read. So a field the Account added but this Workspace left empty, or one the Account removed, prints nothing, even in a strict render, and its emails still publish. The publish checks count any `workspace.<key>` as declared: which fields exist is the Account's data, which the contract's checks can't see.

## Considered options

- **Details as settings that apply at once**, outside the drafts: the SDK renders from the published bundle, so a change would wait for a publish anyway, and the drafts would say there was nothing to publish.
- **A separate name for emails**, beside the Workspace's: two names for one thing, and the switcher and the emails could disagree.
- **Refusing to publish an email that reads a field the Account doesn't define**: removing a field would stop every Workspace's emails from publishing until each was edited.
- **Keeping each Account field's empty value in the Source**: every Workspace would show a change to publish whenever an Admin added a field.

## Consequences

- A typo such as `workspace.phnoe` prints nothing rather than failing a check. The picker inserts only real fields.
- A bundle published before this has no `workspace`; the SDK reads the fixed fields as empty strings there.
- Renaming a Workspace is now a change to publish, like renaming a Tenant (ADR 0045).
- Removing a field leaves each Workspace's value in `workspace_details`, unread; adding a field with the same key again brings it back.
- When Groups and Tenants go (#68), `workspace.*` takes over from `tenant.*`.
