# Livery sends, and provider secrets are encrypted at rest

Until v3 Livery only rendered: the SDK delivered through a send adapter in the customer's own process, with the customer's own provider credentials (ADR 0006). A manager without a developer couldn't send anything. v3 adds `POST /v1/send {email, to, data, workspace?, locale?}`: a send key (ADR 0055) names an email and one recipient, and Livery renders and delivers it, synchronously, with the result in the response.

## Rendering

The API renders with the SDK's own renderer: it loads the latest Version's bundle from the BundleStore (`loadBundle`, `renderEmail` from `@livery/render`), the same bytes the SDK verifies and runs, and keeps the most recent hundred loaded. So a send renders exactly what `livery.render()` would, Workspace level only (`tenant` goes with the level model in #68). Nothing published answers 404 `not_published`, an email the Version lacks 404 `unknown_email`, and a render error 422 `render_failed`.

## The Sending method

Each Account has a Sending method (`accounts.sending_method`, `builtin` by default), and a Workspace may override it (`workspace_settings.sending_method`, null to follow). Its Owners and Admins set the Account's (`PATCH /v1/accounts/{id}/sending`), its Managers the Workspace's (`PATCH /v1/sending`).

- **builtin**: Livery's own sender, from `<workspace slug>@<built-in domain>` with the Theme's sender name (else the Workspace's name), replying to the Theme's reply-to or sender address. Until Livery's SES account is switched on (#63) production refuses it with 503 `sending_unavailable`, and development delivers to the in-memory outbox (`/dev/outbox`). No configuration ever sends real email from it yet.
- **provider**: the Workspace's Provider connection, else its Account's, delivered through the same adapter a customer would run (`@liverymail/send-smtp`, `-mailgun`, `-ses`, and the new MIT `-resend` and `-sendgrid`), from the Theme's sender. No connection anywhere is 409 `no_provider_connection`, no sender address 422 `no_sender_address`, and the provider's refusal 502 `delivery_failed` with its reason.
- **app**: the customer's app sends and Livery only renders, as in v1 and v2. `POST /v1/send` answers 409 `sending_off`; the SDK and the Render server are unchanged.

**Who it's from, as the editor shows it** (the v3 final review, #79). The Brand preview, Send test and the Inbox view used to show the Theme's sender address, while built-in sending sent from Livery's address. `GET /v1/sending/from` (every member, since everyone previews) answers what the editor can't work out from the Theme: the method, `builtinSending`, built-in sending's address (Livery's for the Workspace, or its verified domain's) and the name it uses without a Theme sender name (the Workspace's). The editor puts it together with the Theme's drafts (`apps/editor/src/sender.ts`). Built-in sending now takes the Theme's sender name with or without a sender address; it used to take it only beside an address, against this ADR's own words.

A **test key** never delivers, whatever the method: its email is rendered and kept in the Test inbox (ADR 0052). App mode still refuses a test key, so a misconfiguration shows up in development.

## Provider connections

One connection at most per Workspace and one per Account (`provider_connections`, `workspace_id` null for the Account's). A new RLS policy, `workspaceOrAccountIsolation`, shows a Workspace's transaction its own connection and its Account's, never a sibling Workspace's; an Account's transaction sees only the Account's. Settings that aren't secret (SMTP host, port, security and username; the Mailgun domain and region; the SES region; the SendGrid region) are a plain JSON column. The secrets (the SMTP password, the API key, SES's access key ID and secret) are sealed:

- **AES-256-GCM under `LIVERY_SECRETS_KEY`**, a keyring of `<key id>:<32 bytes base64>` entries. The first seals; every entry opens. The envelope is `v1.<key id>.<iv>.<ciphertext>.<tag>`, and its additional authenticated data is the connection's row ID, so a sealed secret copied onto another row won't open.
- **Rotation** (docs/runbook.md): put a new key first, deploy, run `reseal-secrets` with the Account IDs (it opens each envelope with the key that sealed it and seals it with the first), then drop the old key.
- **Never returned.** The API shows the provider, its settings and the last 4 characters of the main secret (`secretEnding`). A change that leaves a secret out keeps the stored one if the provider is the same. The audit log drops the secret fields like it drops `password` (ADR 0025), and `POST /v1/send` isn't audited at all, since it names a recipient.
- **No key, no connections.** Production without `LIVERY_SECRETS_KEY` refuses to store or use one (503 `secrets_unavailable`) rather than keep secrets in the clear; development makes a throwaway key, since its database lives in memory.

Only signed-in Managers (or an Account's Owners and Admins) set or test a connection; no API key can, as no API key can mint keys (ADR 0023). "Test connection" sends a short email through the connection to the signed-in person's own address, from the Workspace's sender address (or one given), and to no one else.

An SMTP host is the one setting that points anywhere. The API resolves it, refuses loopback, private, link-local (cloud metadata), carrier-grade NAT and multicast addresses, connects to the address it checked (so a second lookup can't land elsewhere), allows only mail ports (587, 465, 25, 2525), requires STARTTLS on `starttls`, and verifies the certificate. Development and tests allow local servers and their self-signed certificates (`allowPrivateHosts`). Mailgun, SES, Resend and SendGrid are fixed HTTPS endpoints; only their documented regions are accepted.

## Considered options

- **Delivering from the SDK only**: no server-side secrets at all, but a person without a developer still can't send, which is the point of v3.
- **A KMS (AWS KMS, Fly's secrets) instead of a key in the environment**: stronger custody, but a paid service and a network call per send; the envelope's key ID leaves room to move there.
- **Several connections per scope, chosen per email**: more flexible, but no one has asked, and "which connection sent this?" would need answering in the editor.
- **Queueing sends**: retries and bursts, but v3 sends one recipient at a time and answers with the result; a queue comes with lists and campaigns, which are out of scope.

## Consequences

- `LIVERY_SECRETS_KEY` joins the production secrets; the API starts without it, with Provider connections off.
- The API now holds customers' provider credentials: a database dump alone doesn't reveal them, but a machine with both the database and the key does.
- `MailSender` gained `replyTo`, which the SES sender maps to `ReplyToAddresses`, for built-in sending.
- Built-in sending's allowance, daily cap and own domains are #63 and the plan ticket; until then built-in sends aren't counted.
