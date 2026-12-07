# A Tenant editor's test send goes to the Editor token's email, without a confirmation link

(Superseded by ADR 0106: the embedded editor is removed, so every test send is a Member's (ADR 0021, 0071).)

A Member's test send goes only to one of their own test addresses, and only after that address confirmed a link emailed to it (ADR 0021). A Tenant editor has no Livery login and no test addresses: the embedded editor's `POST /v1/embed/test-sends` takes the Template, locale, data and time zone, but no recipient, and sends to the `email` claim of the Editor token behind the editor session. The request body is strict, so a `to`, `cc` or `recipients` field is 400. It needs the `test_send` permission, renders at the token's level through `previewDraft` like every preview, and is marked `[Test] ` like a Member's. It comes from the same test address, but never under Livery's name (spec #26, story 4): its display name is the Tenant's sender name from the Theme at the token's level (when the Theme sets a sender address too), or a plain "Test email".

It needs no confirmation link because the platform vouches for the address: the platform's backend signed the token with its Embed key (ADR 0032), and it already knows its own user's email. A confirmation step would also have nowhere to live: the Tenant editor's identity lasts as long as one token, and a new token (the embed's `getToken`) is a new session.

It's rate-limited like a Member's, in the same `test_mail_log` under the same per-Workspace lock: the per-member hourly limit applies per Tenant editor (the token's `sub`, in the new `editor_id` column, with `member_id` null), and the Workspace's limit counts Members' and Tenant editors' sends together. The audit log records the send with the Tenant editor's actor.

## Considered options

- **Test addresses for Tenant editors, confirmed by link as for Members**: the same rule everywhere, but a `sub` the platform names isn't a durable identity Livery could hang addresses on, and the platform signing the email is a stronger statement than a click on a link.
- **Letting the request name the recipient, limited to the token's email**: no gain, and one more input to check.
- **Rate limits per recipient**: a platform signs any `sub` it likes, but also any email, so a per-recipient limit is no stronger; the Workspace limit is what bounds a platform whose key leaked, until the key is revoked.

## Consequences

- Whoever holds an Embed key can send test emails, up to the Workspace's hourly limit, to any address it signs into a token. Revoking the key stops it at once (ADR 0034).
- A test send's log row has either a Member or a Tenant editor (a check constraint), so the Members' test-send history never shows a Tenant editor's sends.
