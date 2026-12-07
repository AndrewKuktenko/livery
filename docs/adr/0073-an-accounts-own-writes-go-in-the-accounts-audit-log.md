# An Account's own writes go in the Account's audit log

The final review of spec #50 found that writes by a signed-in person outside any Workspace (`person`) and by an Account key naming none (`account_key`) were never audited. `recordWrites` skipped them because `audit_events` is a Workspace's table, isolated by `workspace_id` (ADR 0025), and these writes have no Workspace: making, rotating and revoking Account keys, giving and taking Account roles, the Account's sending method and provider connection, common Templates and their publishes, the Account brand, embedding and detail fields.

**A second table, `account_audit_events`, isolated by `account_id` (`accountIsolation`).** It keeps what `audit_events` keeps for a write that isn't a draft: the person (`user_id`), the Account key when one made it (`key_id`), the method, path, status and body, with the same fields left out (`auditDetail`: payloads and secrets, and never a response, so a new key's secret isn't). `recordWrites` sends every successful write to a path under `/v1/accounts/{id}/` there, and never to a Workspace's log, whoever made it (a signed-in person, an Account key, or a person who also sent a Workspace header). `POST /v1/workspaces` goes in both: the new Workspace's log, as before (the route makes its creator its Manager), and its Account's. A common Template's preview is a read and isn't recorded.

**`GET /v1/accounts/{id}/audit`** lists it newest first for the Account's Owners and Admins (anyone else is told there's no such Account), each entry with the person's email and a sentence in a Manager's words (`apps/api/src/account-audit.ts`, as ADR 0072 does for a Workspace's): "Made a send key, platform", "Made ana@example.com an Admin", "Changed how the account's workspaces send", "Changed the account brand's primary colour", "Published the common email Booking confirmed", "Made the workspace Harbor Lodge". A common email is named by its name now; a deleted one is "a common email".

## Considered options

- **Let `audit_events.workspace_id` be null for the Account's rows**, isolated like `provider_connections` (a Workspace sees its Account's rows). Every Workspace's log would then list its Account's key and role changes, which its Managers shouldn't read, and `workspaceIsolation` on that table would have to change.
- **Write each Account write into every Workspace's log.** The rows multiply with the Workspaces, and an Account with none (someone who signed up to join another's, ADR 0048) would record nothing.

## Consequences

- The editor can show the Account's log in the Account area; until it does, the API and Seam 1 (`apps/api/test/audit-log.test.ts`) are its readers.
- A write by a person to their own settings (notification settings, connected assistants, accepting an invitation) is still in no Account's log: it's theirs, not the Account's. Accepting an invitation is in the Workspace's log, as before.
