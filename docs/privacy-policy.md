# Livery privacy policy

What Livery keeps about the people who use it and about the people their emails go to, and why.

**Effective:** December 7, 2026

**Who we are:** Livery is run by Andriy Kuktenko, in the United States ("Livery", "we").
Questions and requests: [support@liverymail.com](mailto:support@liverymail.com).

Livery is a service for designing, publishing and rendering the emails that businesses send from
their software. This policy covers three kinds of people:

- **People who use Livery**: everyone who signs in to the dashboard, as an Account's Owner or
  Admin or as a Manager, Editor or Viewer of a Workspace, and the AI assistants they connect.
- **People who receive the emails** (recipients). How much of their data Livery sees depends on
  how an Account sends: often none. See [Recipient data](#recipient-data).
- **People who visit this site**. See [This site](#this-site).

For your sign-in itself (your name, email address, password, sessions and the way you sign in),
for error reports and product analytics, and for email you write to us, Livery is the controller.
For what happens inside an Account (your Role there, invitations, what is built, the Audit log,
test sends and everything sent through Livery), the Account is the controller and Livery is its
processor, under the [data processing agreement](dpa.md).

## What we collect, and why

### Your sign-in

- **Name and email address**, to sign you in, send you sign-in links, invitations and
  notifications, and show who changed what. A name and an email address are needed to have a
  sign-in. Everything else is optional.
- **Password**, stored only as a hash, if you set one.
- **Sessions**: for each one its IP address, browser user agent and expiry, so you can stay
  signed in and so we can spot misuse.
- **Your Accounts and Workspaces**, and your Role in each.
- **Invitations**: the email address someone invited, who invited them and to which Role.
- **Sign-in rate limiting** counts attempts by IP address, in memory, to stop password guessing.

### Signing in with Google or GitHub

If you choose "Continue with Google" or "Continue with GitHub", you sign in at that provider, and
it tells us your **email address**, whether it has **verified** that address, your **name** and
your **ID at that provider**. We ask for nothing more: from Google your basic profile and email
(`openid`, `email`, `profile`), from GitHub your profile and email addresses (`read:user`,
`user:email`). We keep your email address, your name, the provider you use and your ID there, to
sign you in again. We don't keep your profile picture, and we don't keep the access tokens the
provider gives us, so we can't act on your Google or GitHub account. We use a provider's sign-in
only if it has verified your email address. You can stop at any time by removing Livery's access
in your Google or GitHub account settings, and sign in with an emailed link instead.

### What you build in a Workspace

Emails and their fields and sample data, Brand settings, Saved sections, Workspace fields,
published Versions, settings, Publish requests, and API keys (stored as hashes, with the time and
count of their last use). Uploaded images (logos, header images) are stored in a **public** bucket
and anyone with their address can open them: upload only images meant to appear in emails.

Sample data is yours to choose: use made-up data, not real recipients'.

### The Audit log

Every change made through the API is recorded: who made it (a person, an API key or an AI
assistant), when, the route, the result, and what changed. That can include an email address
typed into a request, such as the address someone was invited at. A Workspace's Managers can read
its Audit log; an Account's Owners and Admins can read the Account's.

### Test sends

A test email goes to your own sign-in address, or to another person of the Workspace. To send
tests anywhere else you add a test address, which we confirm by a link sent to it. We keep those
addresses, and a log of each test send: who asked, to which address, which email, when, and the
mail provider's message ID.

### Notifications

When something needs you, such as a Publish request, Livery emails you. You choose which of these
you get in your settings. A queued notification holds your address and its text, and is deleted a
day after it's sent.

### AI assistants

If you connect an AI assistant (through MCP and OAuth), we keep the assistant's name, its web
addresses, the access it was granted and its tokens (as hashes), so it can act for you and you
can disconnect it.

### Error reports

When something breaks, on our servers or in the dashboard in your browser, an error report goes to
our error tracker. It is set up to send no request bodies, cookies, headers, URL query strings or
screen recordings, and nothing you typed or clicked. A report from the dashboard names you by an
internal ID only, never your name or email address.

### Product analytics

So we can see which parts of the dashboard people use, it sends us page views and a few named
events: signing in; creating, saving, publishing, asking to publish and test-sending an email;
inserting a field; and changing a Brand setting. Each carries the page's address (without its
query string) and your browser's type and screen size. They name you by the same internal ID,
never your name or email address, and never carry what you wrote: no email content, field
examples, recipient data or Brand values. Nothing is recorded from the screen, and nothing you
type is captured. If your browser sends Do Not Track or Global Privacy Control, the dashboard
sends no analytics at all, so turning either on is how you object to analytics. Error reports are
still sent.

Error reports and analytics go from your browser straight to those two providers, which see your
IP address as any web server does. Both are set not to store it.

### When you write to us

Email to [support@liverymail.com](mailto:support@liverymail.com) is forwarded to a mailbox we
read. We keep what you wrote, and your address, to answer you.

## Recipient data

### Through the SDK (the usual way)

The `liverymail` SDK downloads your published emails and renders them **inside your own
application**. The data you render with (your recipients' names, bookings, amounts and so on) and
the emails rendered from it **never reach Livery**. Emails are sent by your own mail provider
through the send adapters (SMTP, Mailgun, Amazon SES, Resend, SendGrid), not by Livery. The same
is true of a Render server you host yourself.

### When Livery sends

An Account can have Livery send an email for it: from its app with `POST /v1/send`, one recipient
at a time, or with Send in the editor, to up to 50 people at a time. The email goes out through
the email provider the Account connected or, when it has connected none, through
[Livery's own sending](#liverys-own-sending). Then the recipient's data passes through Livery:

- **The data the email is rendered with** is used to render that one email, in memory, and is
  not kept, logged or sent to the error tracker.
- **The email is handed to the mail provider** the Account connected (an SMTP server, Resend,
  SendGrid, Mailgun or Amazon SES), or to Amazon SES under Livery's own account, which delivers
  it.
- **A Sent log entry** is kept for each email, so the Account can see whether it went out: the
  recipient's **email address**, the email's **subject**, which email it was, when, whether it was
  sent, failed or refused and why, and the provider's message ID. After **30 days** the address,
  the subject and the reason are deleted; what remains (which email, when, and how it went) no
  longer says who the email went to, and is kept for counts.
- **Sends with a test key** are never delivered. They go to the Workspace's Test inbox, which
  also keeps the rendered email itself, with whatever data it was rendered with, for the same
  **30 days**.

Everyone in a Workspace can read its Sent log and Test inbox.

### Provider connections

An Account that connects its email provider gives Livery that provider's settings and a secret
(an API key or SMTP password). The secret is stored **encrypted**, is used only to send the
Account's emails and test emails, and is never shown again.

### Livery's own sending

An Account that connects no provider can have Livery send its emails itself. They go out through
Livery's own Amazon SES account, from an address at `mail.liverymail.com` until the Account
verifies a domain of its own, then from that domain. Then:

- **Amazon SES delivers the email**, so it handles the recipient's address and the email itself,
  as any mail provider does.
- **Bounces and spam complaints.** Amazon SES tells Livery when an email could not be delivered
  for good, or its recipient marked it as spam. Livery keeps a count of those for each Account,
  without the recipient's address, and pauses an Account's sending when too many of its emails
  bounce or are marked as spam.
- **Addresses not to send to again.** Amazon SES keeps a list, in Livery's account, of the
  addresses that bounced for good or complained: the address, which of the two, and when. Livery
  doesn't send to an address on it again, for any Account that sends this way, and an address
  stays on it until we take it off. Write to us to have one taken off.
- **A domain you verify** to send from is kept with your Account and registered with Amazon SES,
  and is removed from both when you stop using it.

### A Render server Livery hosts

For apps that don't run Node, the Render server renders an email over HTTPS: you send it an
email's key, a Workspace and your recipient's data, and it returns the rendered email. Host it
yourself and no recipient data reaches Livery. On request Livery can host one for you. Then that
data passes through our servers:

- It is held in memory only for the time it takes to render, then discarded.
- It is **not** written to disk, cached, logged or sent to the error tracker. The request log
  holds only metadata: the route, status, duration, Workspace, email, Version and error code.
- It is used only to render that email.

### Images in an email

When a recipient opens an email, their mail program loads its images from our storage provider,
which sees the recipient's IP address as any web host does. Livery keeps no record of those
requests and adds no open or click tracking.

## This site

`liverymail.com` sets no cookies and loads no analytics, advertising or other companies' scripts.
Its fonts are its own files. It keeps one thing in your browser's local storage: whether you
chose the light or dark theme. Its host sees your IP address when you load a page, as any web
host does.

## Cookies

The dashboard uses only the cookies needed to sign you in and keep you signed in. We use no
advertising or tracking cookies, and no other company collects information through Livery about
what you do on other sites. The dashboard keeps a few preferences in your browser's local
storage, such as the Workspace you last opened. Product analytics (above) writes nothing to your
browser: no cookie, and nothing in its storage.

## Who else handles the data

| Company | What for | Where |
| --- | --- | --- |
| Fly.io | Hosting the API and the dashboard | United States (Virginia) |
| Neon | The database | United States (AWS us-east-1) |
| Cloudflare R2 | Published emails and uploaded images, and serving those images to mail programs | Cloudflare's network |
| Amazon SES | Livery's own mail (sign-in links, invitations, confirmations, notifications and test sends), and the emails of Accounts that have Livery send for them | United States |
| Sentry | Error reports, from our servers and the dashboard | United States |
| PostHog | Product analytics from the dashboard | United States |
| Cloudflare | This site, and forwarding the email you send us | Cloudflare's network |
| Google | The mailbox your email to us is read in | United States |

The first six handle Accounts' data, and are the sub-processors the data processing agreement
refers to. The last two handle only this site and the email you write to us. We tell Accounts before adding a company that handles their data, as the data processing
agreement says.

We don't sell personal data or share it for advertising. We disclose personal data when the law
requires it, such as a court order, and tell the Account or person concerned first unless the law
forbids that. If Livery moves to a company, one we form or one that takes it over, the data moves
with it under this policy, and we tell Accounts' Owners before it does.

When you continue with Google or GitHub to sign in, that company isn't handling data for us: you
sign in at your own account there, under its privacy policy, and it tells us who you are (see
[Signing in with Google or GitHub](#signing-in-with-google-or-github)).

## International transfers

Livery runs in the United States. No adequacy decision of the European Commission or the United
Kingdom covers Livery, so the law that protects your data here may be weaker than where you live.
When you sign in, you give your data to us in the United States yourself. When an Account in the
European Economic Area, the United Kingdom or Switzerland puts personal data into Livery or sends
it through Livery, the Standard Contractual Clauses apply to that transfer, with the UK addendum
where it applies, as the data processing agreement sets out.

## How long we keep it

- **An Account and its Workspaces**: while the Account exists. An Owner can delete the Account
  under Account settings. That removes its Workspaces, emails, keys, Sent log and Audit logs from
  the database at once. Published Versions and uploaded images are removed from storage within 30
  days of the deletion. You don't need to ask.
- **Your sign-in**: while you have it. Deleting an Account doesn't delete the sign-ins of its
  people. To have yours deleted, or your name or email address changed, write to us; we do it
  within 30 days.
- **Database backups**: the database provider keeps a history we can restore from for up to 7
  days. Deleted data leaves it by then.
- **Sessions**: until they expire or you sign out.
- **Audit log and test-send log**: while the Account exists.
- **Sent log**: recipients' addresses, subjects and failure reasons for **30 days**, then deleted;
  the Test inbox's emails for the same 30 days.
- **Notifications**: a day after they're sent.
- **Provider connections**: until the Account disconnects the provider or is deleted.
- **Past payments**: Livery no longer takes payments. Stripe keeps its own record of those made
  before December 7, 2026, as its policy and the law say.
- **Error reports**: up to 90 days, by the error tracker's retention.
- **Product analytics events**: up to a year, by the analytics provider's retention.
- **Recipient data through a Render server Livery hosts**: not kept (above).
- **Email you send us**: while we need it to answer you and keep a record of what we agreed.

## Your rights

Depending on where you live (for example under the GDPR, the UK GDPR or the CCPA) you can ask to
see, correct, delete or export your personal data, object to or restrict how we use it, and
complain to your data protection authority. Write to
[support@liverymail.com](mailto:support@liverymail.com); we answer within 30 days. If your data is
in an Account's Workspace (as a recipient, say), we'll pass your request to that Account, which
decides on it as the controller.

Our legal bases under the GDPR and UK GDPR: to run your sign-in, Account and Workspaces, our
contract with you or, when you use Livery for a company or were invited by one, our legitimate
interest in providing the service to it. For sessions' IP addresses, rate limiting, error reports
and product analytics, our legitimate interests in keeping Livery secure, preventing abuse, fixing
errors and seeing which parts of the dashboard are used. Where we ask for your consent, you can withdraw it at any time by writing to us.

## Security

Data is encrypted in transit (HTTPS) and at rest by our providers. Each Workspace's data is
separated in the database by row-level security. Passwords, API keys and assistant tokens are
stored only as hashes, provider secrets encrypted (AES-256-GCM), and published emails are signed
so the SDK can check them. More on the [Security and data](https://liverymail.com/security/)
page.

## Children

Livery is a business service and isn't meant for anyone under 18. We don't knowingly collect
children's data. If a child has signed up, tell us and we'll delete it.

## Changes

We'll post changes here with their date, and email Accounts' Owners about material ones before
they take effect.
