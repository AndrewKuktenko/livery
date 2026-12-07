# `send()` returns a result, and send adapters have one method

`livery.send({ template, data, to })` renders, then calls the configured adapter's only method, `deliver(email): Promise<DeliveryReceipt>`. The `SendAdapter`, `OutgoingEmail` and `DeliveryReceipt` types live in `liverymail` (`packages/sdk/src/send.ts`). `@liverymail/send-smtp` (Nodemailer, a peer dependency), `@liverymail/send-mailgun` (plain `fetch`) and `@liverymail/send-ses` (Amazon SES's v2 API over `fetch`, signed with `aws4fetch`) are separate packages that import only those types, so the SDK stays dependency-light and anyone can write an adapter as an object literal.

`send()` never throws. It resolves with `{ ok: true, version, fallback?, delivery }` (`fallback` as on `render()`, ADR 0015) or `{ ok: false, stage, error }`, where `stage` is `"render"` (no bundle, unknown Template, Liquid error: Livery's side) or `"deliver"` (no adapter, no sender address, no recipients or one that isn't an email address, or the adapter or provider refused: the developer's side). Adapters signal refusal by throwing or rejecting; `send()` converts that. We chose a result over throwing on delivery errors because callers would otherwise need two error paths for one call, and the spec's rule ("`send()` never throws") is simplest to enforce and test when it has no exceptions.

The sender comes only from the resolved Theme: `render()` returns `from: { name?, address }` and `replyTo?`, each absent when the Theme field is empty. `send()` has no `from` override. A Theme without a sender address fails at the `"deliver"` stage before the adapter is called.

## Consequences

- #8's `strict` mode and `onError` hook wrap this result; strict mode is the only path where `send()` may throw.
- When #9 adds `text` to `RenderedEmail`, pass it into `deliver()` in `packages/sdk/src/livery.ts`. Both adapters already send `text` when present.
- When #5 adds per-Tenant entries, sender fields must come from the entry that rendered (each entry has its own resolved `theme`), not from the Workspace default.
- `OutgoingEmail` carries only `to` recipients: no cc, bcc, attachments or custom headers in v1.
- An adapter's error says what became of the email in its own terms, inside `{ ok: false, stage: "deliver", error }`: `@liverymail/send-ses` rejects with an `SesError` whose `kind` is `rejected` (SES refused this email), `retryable` (throttling, a 429, or a 5xx) or `failed` (the rest).
