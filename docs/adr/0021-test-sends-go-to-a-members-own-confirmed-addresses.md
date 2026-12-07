# Test sends go to a member's own confirmed addresses, counted in the database

`POST /v1/test-sends` takes one Template and one `to`, renders the email from the current drafts through `previewDraft` (the publish path, as `POST /v1/preview` does), marks the subject `[Test] `, and sends it through Livery's own sender from `LIVERY_TEST_SEND_FROM`. The rules that keep it from being a spam relay are in `apps/api/src/test-sends.ts`:

- **One address, the sender's own, confirmed.** A test address belongs to the member who added it (`test_addresses.member_id`); nobody else in the Workspace can see it, remove it or send to it. `to` must be one of the caller's addresses with `verified_at` set, or the request gets 403 `address_not_verified` (the member's own sign-in email needs no address since ADR 0057). The request body is a strict object with one `to` that must be one email address, so arrays, comma or semicolon lists, display names and `cc`/`bcc`/`recipients` fields are 400. A CLI key acts as its member, so an agent sends to its human's addresses only.
- **Confirmation is a button, not a link.** The emailed link (`GET /v1/test-addresses/confirm?workspace=&token=`, the only unauthenticated `/v1` route besides Better Auth's) opens a page with a Confirm button that POSTs to the same URL. Mail scanners that fetch every link (Outlook Safe Links, corporate gateways) would otherwise confirm an address on its owner's behalf, which is exactly what someone abusing test sends would want. Tokens are 32 random bytes, stored as SHA-256, used once, and expire after 24 hours.
- **Limits per member and per Workspace, in the database.** Test sends and confirmation emails each have an hourly limit per member and per Workspace (`DEFAULT_TEST_SEND_LIMITS`: 10 and 50 sends, 5 and 20 confirmations), plus at most 10 addresses per member. Each email takes a row in `test_mail_log` under `pg_advisory_xact_lock` on the Workspace, so parallel requests and several API machines count each other. A 429 carries `retryAfter` (and `Retry-After`): when the oldest blocking row leaves the hour. A send that never went out (a render error, or the sender refusing) gives its slot back.
- **SES through aws4fetch.** `apps/api/src/mail/ses.ts` calls SES v2 `SendEmail` with SigV4 from aws4fetch over an injectable `fetch`, the same choice as R2 (ADR 0019). `MailSender` takes one `to`, never a list. `main.ts` uses the same sender for magic links, invitations and test-address confirmations (from `LIVERY_MAIL_FROM`), so production mail needs only `LIVERY_SES_REGION` and an IAM key.

## Considered options

- Workspace-wide test addresses that any member can use: convenient for a team, but one confirmed address then becomes a target every member (and every member's agent) can mail, and removal by one member surprises the others. Per-member keeps the blast radius at one person who proved they own the inbox.
- Confirm on GET: one click less, but scanners confirm it.
- In-memory or Redis rate limits: no table, but limits would reset on deploy, differ per machine, and need another service. The table is also a record of what was sent where.
- `@aws-sdk/client-sesv2` (research/STACK.md): heavy, and injecting a fake needs a custom request handler. Hand-written SigV4 was tried first and matched AWS's worked example, then dropped for aws4fetch once ADR 0019 had brought it in.

## Consequences

- The MCP test-send tool (#19) is one call to `POST /v1/test-sends`; agents list their human's addresses with `GET /v1/test-addresses` and can't add a confirmed one on their own, since confirming needs the inbox.
- The limits are deps (`AppDeps.testSends.limits`), not Workspace settings. Raising them per plan comes with billing.
- In development nothing leaves the process: mail lands in an in-memory outbox, printed and listed at `GET /dev/outbox` (in-memory database only), which the editor's smoke test reads.
