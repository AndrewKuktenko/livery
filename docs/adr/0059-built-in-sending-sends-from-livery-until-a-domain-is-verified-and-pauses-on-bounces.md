# Built-in sending sends from Livery until a domain is verified, and pauses on bounces

ADR 0051 made built-in sending the default Sending method, but left it a stub: production refused it and development wrote to the outbox. Built-in sending puts every customer's emails on Livery's own SES account and Livery's domain, so one careless or abusive Account can get the whole account suspended. This records how it's switched on, who its emails come from, and what keeps one Account from spoiling it for the rest.

## Switched on by the founder

`LIVERY_BUILTIN_SENDING=on` swaps the refusing sender for SES (`builtin-sending-env.ts`, read by `main.ts` and the worker). On, it needs Livery's SES region and keys, a configuration set (`LIVERY_BUILTIN_CONFIGURATION_SET`) and the SNS topic that set publishes bounces and complaints to (`LIVERY_SES_NOTIFICATIONS_TOPIC`), and refuses to start without any of them: built-in sending without its bounces would have nothing to stop abuse. Off, `POST /v1/send` answers 503 `sending_unavailable` for built-in sending as before. The in-memory dev API ignores the switch: its emails go to the outbox and its SES identities live in memory, so development never reaches AWS or a real inbox.

## From Livery's address, then the Workspace's own

Until a Workspace verifies its own domain, its emails come from `<workspace slug>@<built-in domain>` with the Theme's sender name, replying to the Theme's reply-to (or sender address). A Manager adds a **Sending domain** by naming the address emails should come from (`PUT /v1/sending/domain {fromAddress}`):

- Livery creates an SES domain identity for the address's domain with Easy DKIM, and a custom MAIL FROM domain `livery.<domain>` (`mail/ses-identities.ts`), so bounces come back under the customer's domain and SPF aligns.
- The API shows six DNS records: three DKIM CNAMEs, the MAIL FROM's MX and SPF TXT, and a DMARC TXT marked recommended (SES doesn't check it). Each comes with its full name and the name without the domain (`host`), which most DNS providers want.
- The worker's `sending-domain-check` job (every 5 minutes) asks SES about each domain still waiting, through `pending_sending_domains()`, a `SECURITY DEFINER` function that returns only Workspace IDs; each is then read and updated in its own `withWorkspace()`. The editor also asks (`POST /v1/sending/domain/check`) every few seconds while its page is open. When SES says the domain may send, the status is `verified` and built-in sending sends from the chosen address; when SES gives up (72 hours without the DKIM records), it's `failed`.
- A domain belongs to one Workspace at a time: a unique index on non-failed rows refuses another (409 `domain_in_use`), and Livery's own domains are refused (422 `domain_not_allowed`). Otherwise a second Workspace could send as a domain someone else verified. A failed domain frees the name, and its identity is left alone, since another Workspace may have claimed it since.
- Stopping (`DELETE /v1/sending/domain`) deletes the identity and goes back to Livery's address.

The domain belongs to a Workspace, not to the Account, because a Workspace is one sender: each of Stayline's hotels sends from its own domain.

(Amended by ADR 0078: an Account also verifies one domain of its own, which every Workspace without a verified one sends from, and verifying it lifts the Account's daily cap.)

## The daily cap

An Account's Workspaces send at most 100 emails a UTC day from Livery's address (`UNVERIFIED_DAILY_CAP`); the next answers 429 `unverified_domain_cap_reached` (its own code since #77; the plan's daily cap is `daily_cap_reached`) and is logged as refused. Emails from a verified domain don't count, since they can't hurt Livery's domain. The count is the Account's, so making more Workspaces doesn't raise it, and it's taken under an advisory lock per Account so two sends can't both take the last place. A send SES refused gives its place back. The plan's own allowance and daily cap (#64, ADR 0054) come on top of this one.

## Bounces and complaints

SES publishes Bounce and Complaint events of the configuration set to SNS, which posts them to `POST /webhooks/ses`, outside `/v1` and its credentials:

- **The signature is the credential.** A message is accepted only if it's signed (SignatureVersion 1 or 2) by the certificate at its `SigningCertURL`, that URL is an SNS host's (`sns.<region>.amazonaws.com`, https, `.pem`), and its `TopicArn` is the configured topic (`mail/sns.ts`); anything else is 403 `invalid_signature`. A subscription confirmation for the topic is confirmed by fetching its `SubscribeURL`, itself checked to be SNS's. Tests sign with a certificate `openssl` generates on the machine.
- Each email carries SES tags naming its Workspace, which the event brings back. A permanent bounce or a complaint becomes a `sending_events` row against the Workspace's Account, once per SNS message ID. Transient bounces (a full inbox) don't count, as in SES's own bounce rate.
- Above **5% bounces or 0.1% complaints** of the Account's built-in sends over the **last 7 days**, the Account's built-in sending is paused (`accounts.sending_paused_at`): `POST /v1/send` answers 409 `sending_paused`, logged as refused, and every Owner gets an email saying why. Provider and App sending aren't affected; their reputation is the customer's own.
- The rates count only once the Account sent **at least 20 emails** in the window. The spec says only "above 5% / 0.1%"; without a floor, one mistyped address in a new Account's first three test emails would pause it.
- Only the operator script `resume-sending` resumes an Account (docs/runbook.md). It forgets the Account's bounces and complaints so far, so the rates start over.

`sending_events` holds no recipient, only what kind of event, when, which Workspace and whether it was from the Workspace's own domain. That's why it is isolated by the Account (`accountIsolation`), so a Workspace's transaction can count across its Account, unlike the Sent log, whose rows name people.

## Considered options

- **An Account-wide Sending domain**: one setup for every Workspace, but most Accounts with several Workspaces send under several names, and a Manager couldn't set it up.
- **Polling SES's account-level reputation instead of a webhook**: no public endpoint, but it's one number for all customers, so it can't tell which Account to pause.
- **Pausing on the exact spec rates with no floor**: simplest, but it punishes the first test emails, when people mistype most.
- **Unpausing automatically after a while**: less operator work, but an Account that caused it would just do it again; a person should look first.
- **Checking each domain only when its page is open**: no worker job, but a Manager who adds the records and closes the tab would never see it verified.

## Consequences

- Until `LIVERY_BUILTIN_SENDING=on`, `GET /v1/sending` and the Account's say `builtinSending: "off"` (amended by the v3 final review, #77), so the editor says Livery doesn't send yet rather than that it already does; a send through it answers 503 `sending_unavailable`.
- A built-in send that Livery's own SES refuses or can't be reached for answers the same 503 `sending_unavailable`, in Livery's words (amended 2026-11-25, after production showed a customer SES's refusal with Livery's AWS account number in it). What SES said goes to the server's log and Sentry. It used to be 502 `delivery_failed`, which the editor reads as "your email provider didn't accept it".
- The API's IAM user needs the SES identity actions on top of `ses:SendEmail` (runbook, "Switch built-in sending on"), and production must run the worker for domains to verify while no one is watching.
- A webhook outside `/v1` is now public; it does nothing without SNS's signature for Livery's topic.
- The Sent log doesn't mark which sends bounced; the counts are the Account's. Showing a bounce on its Sent log row is a later change.
