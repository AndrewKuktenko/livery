# The Sent log keeps recipients for 30 days

ADR 0041 made the hosted Render server the one place recipient data reaches Livery, and it keeps none. Sending (ADR 0051) can't work that way: a Manager asks "did it go out?" days later, and a test key's email has to be somewhere they can open it. So Livery now keeps a **Sent log**, and this amends ADR 0041: the Render server still keeps nothing; `POST /v1/send` does keep a little, for a fixed time.

## What a row holds

`sent_emails`, one row per `POST /v1/send` that reaches a published email (not one refused before that: a bad key, App mode, nothing published):

- the Workspace, the email's key, the Version, the send key, the time (the API's clock);
- the **recipient** and the rendered **subject**;
- the status: `sent`, `failed` (it couldn't render, or the provider refused) or `refused` (no connection, no sender address); `queued` is reserved for a queue v3 doesn't have;
- the method and provider, the provider's message ID, and an error code and message;
- `test`, for a test key's send: those rows are the **Test inbox** and also keep the rendered **HTML**, so the editor can show the email. A real send's HTML is never kept.

`GET /v1/sent` lists the last 30 days, newest first (`?test=true` for the Test inbox), to anyone who can read the Workspace; `GET /v1/sent/{id}` adds a test row's HTML.

## The purge

After 30 days a row's recipient, subject, HTML and error message are cleared and `purged_at` set; what remains (which email, when, which Version, how it went) stays for counts and plan allowances. The worker runs it daily (`sent-log-purge`, 03:17 UTC, scheduled by pg-boss) through `purge_sent_emails()`, a `SECURITY DEFINER` function the migrations create. It is the one write that crosses Workspaces, so it can do only this: it takes no arguments, and the 30 days are in its body, so no caller can clear newer rows. Every other query stays behind `withWorkspace()`. `test/sent-log-purge.test.ts` runs the handler at its entry point (ADR 0030) beside a Seam 1 API whose clock is set back.

The data never goes elsewhere: `POST /v1/send` isn't written to the audit log (a Send from the editor, `POST /v1/templates/{key}/send`, is, without its recipients or their details), its body never reaches Sentry (ADR 0019), and the access log holds no recipient.

## Considered options

- **Keep nothing, like the Render server**: no personal data at rest, but no answer to "did it go out?", and no Test inbox.
- **Keep counts only, from the start**: private, but the Manager's question is about one recipient.
- **Delete whole rows after 30 days**: simpler, but plan allowances count by month and need the rows.
- **Keep real sends' HTML too**: the editor could show what each recipient got, but that is every recipient's rendered data (bookings, amounts) for 30 days, and the email's Version already says what it looked like.

**A Send test is a row too** (amended by the v3 final review, #77). Sent offered "Send a test" when it was empty, and stayed empty after one. Now each Send test from the editor (ADR 0057, 0071), sent or failed, writes a row with `test_send` true (`testSend` on `SentEmail`): `test` false, so it's in Sent and not the Test inbox, no Version (it's the drafts') and no method (Livery's test sender sends it). Its recipient is purged after 30 days like any other's, and it never counts against a plan (that's `sending_events`).

## Consequences

- The privacy policy (docs/privacy-policy.md) says what's kept, for how long, and that a Workspace in App mode, or using the SDK, still sends Livery nothing.
- Staging runs no worker, so its rows aren't purged; it holds only test data.
- Deleting a Workspace deletes its Sent log with it (`on delete cascade`).
