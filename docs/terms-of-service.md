# Livery terms of service

The agreement between you and Livery for using the Livery service, in plain words.

**Effective:** December 7, 2026

**Who we are:** Livery is run by Andriy Kuktenko, an individual in Florida, United States
("Livery", "we"). Questions: [support@liverymail.com](mailto:support@liverymail.com).

These terms cover the Livery service: the dashboard at `app.liverymail.com`, the API, the hosted
MCP server, the Render server and this site. The
[privacy policy](privacy-policy.md) says what we do with personal data, and the
[data processing agreement](dpa.md) is part of these terms wherever you use Livery to handle
other people's personal data.

By creating an Account or using the service you agree to these terms. If you use Livery for a
company or other organisation, you agree for it, you confirm you're allowed to, and "you" means
that organisation.

## The service

Livery is a service for designing, publishing and rendering the emails your software sends, with
a Workspace for each business you serve. What each part does is described on this site and in
the documentation.

Livery is new and it changes. We may add, change or remove features. If we remove something you
rely on, or change it in a way that breaks how your app sends, we'll tell your Account's Owners
by email at least 30 days before, unless the change is needed sooner to keep the service safe or
lawful, or a provider we depend on forces it.

## Your Account

- Give us a real name and an email address you read. We send sign-in links, invitations and
  notices about your Account there.
- Keep your passwords, send keys and developer keys secret. You are responsible for what is done
  with them, and for what the people and assistants you invite do in your Account and its
  Workspaces.
- Tell us at once if you think a key or an account was used by someone who shouldn't have it.
- Livery is a service for businesses. You use it for your business or your work, not as a
  consumer, and you must be at least 18.
- You may not use Livery from a country or region under a United States trade embargo, or if
  United States sanctions forbid us to deal with you. We may close such an Account at once.

## What you put into Livery

Your emails, designs, Brand settings, images, sample data and everything else you or your people
put into Livery stay yours. You give us permission to store, copy, process and show them only as
needed to run the service for you: to keep them, publish them, render them, send them when you
ask, back them up, keep the service secure and fix faults.

You are responsible for what you put in. You confirm that you have the right to use it, and that
it and the emails made from it break no law and nobody else's rights.

Two things to know:

- **Uploaded images are public.** Anyone with an image's address can open it, because an email
  has to show it. Upload only images meant to appear in emails.
- **Sample data should be made up.** Don't use real recipients' details as an email's sample
  data.

## The emails you send

You are the sender of every email made with Livery, and so are the businesses whose Workspaces
you run. Emails go out through the email provider you connect, through Livery's own sending, or
from your own application. That means:

- You must have the right to email each recipient, and you must follow the law that applies to
  your emails, where you are and where your recipients are: for example CAN-SPAM, the GDPR and
  ePrivacy rules, and CASL.
- You must follow your email provider's own terms.
- Deliverability, bounces, complaints and unsubscribes are yours to handle with your provider.

**When Livery sends for you.** If you connect no provider, Livery can send your emails through
its own Amazon SES account, so Amazon's [Acceptable Use Policy](https://aws.amazon.com/aup/)
applies to them too. Every Account that sends this way shares that account, so it has limits:

- Each plan includes a number of emails a month and a day
  ([Pricing](https://liverymail.com/pricing/)). Above it, further emails are refused, not sent
  late.
- We pause an Account's sending through Livery when, over the last 7 days, more than 5% of its
  emails bounced or more than 0.1% were marked as spam (once it has sent at least 20 in them),
  and we email its Owners. Write to us to have it resumed. What you send through a provider you
  connect is not paused.
- An address that bounced for good or complained is not sent to again through Livery, by any
  Account.

## What you may not do

You may not use Livery to:

- send spam, or email people who haven't agreed to hear from you where the law asks for that;
- send phishing, malware, fraud, or anything that pretends to come from someone it doesn't;
- send or store anything unlawful, or that infringes someone else's rights;
- put into Livery, or send through it, health information covered by HIPAA, information you know
  is about children under 13, card and bank account numbers, or government ID numbers. Livery
  isn't built for them and doesn't sign business associate agreements;
- break into, probe or overload the service, or get around its limits, including the limits of
  your Plan;
- reach another customer's Account, Workspaces or data;
- resell the hosted Livery service itself as your own service. Giving the businesses you serve their own Workspaces
  is what Livery is for, and is fine.

We may suspend an Account or a Workspace that does any of this, that puts the service or other
customers at risk, or where the law requires it, and remove what breaks these rules. Unless it's
urgent we'll write to you first and give you a chance to fix it.

## Copyright complaints

If you believe something stored on Livery, such as an uploaded image, infringes your copyright,
write to [support@liverymail.com](mailto:support@liverymail.com). Say which work is yours, where
the copy is on Livery and how to reach you; state that you believe in good faith the use isn't
authorised and that your notice is accurate, and that you own the work or act for its owner; and
sign it. We remove what a valid notice names and tell the Account that put it there, which may
answer. We close the Accounts of people who infringe repeatedly.

## Plans

- **Livery is free.** The hosted service costs nothing, within the limits on the
  [pricing page](https://liverymail.com/pricing/). We don't take payments.
- For more than those limits allow, write to us: we may raise them for your Account, at no
  charge, or you can run your own copy of Livery (see "Open source").
- We may change the limits. If a change lowers one, we'll tell you by email at least 30 days
  before it, and nothing your Account already has is removed because of it.
- Accounts that paid for a plan before December 7, 2026 keep that plan's limits, free, and are
  no longer charged.

## Open source

Livery's code is open source and published at
[github.com/AndrewKuktenko/livery](https://github.com/AndrewKuktenko/livery). The dashboard, the
API and the rest of the server are under the GNU Affero General Public License v3.0; the
`liverymail` SDK, the `@liverymail/cli` command and the `@liverymail/send-*` adapters are under
the MIT licence. The licence that comes with the code governs what you do with the code,
including running your own copy. These terms govern only the hosted service we run.

If you send us ideas or feedback, we may use them without owing you anything.

## Availability and support

We work to keep Livery running, but we don't promise it will always be up or free of errors, and
we offer no service-level agreement. Support is by email at
[support@liverymail.com](mailto:support@liverymail.com).

Your app doesn't have to depend on us being up: the SDK renders from the last Version it
downloaded. [What you keep if Livery stops](https://liverymail.com/about/#if-livery-stopped).

If we decide to shut Livery down, we'll tell your Account's Owners by email at least 60 days
before, and the dashboard's Export HTML will keep working until then.

## Ending

- **You** can stop using Livery at any time. An Owner can delete the Account under Account
  settings. To have one Workspace or your own sign-in deleted, write to
  [support@liverymail.com](mailto:support@liverymail.com).
- **We** may end your Account if you seriously or repeatedly break these terms, if the law
  requires it, or if we shut the service down. We may also end an Account for any other reason.
  Except for
  serious abuse or where the law requires it, we'll give you at least 30 days' notice by email.
- **Afterwards** we delete the Account's content: from the database at once, and published files
  and uploaded images from storage within 30 days, as the privacy policy says. The emails your
  app has already downloaded stay where they are.

## No warranty

**Livery is provided "as is" and "as available". To the fullest extent the law allows, we give no
warranties, express or implied, including of merchantability, fitness for a particular purpose
and non-infringement. We don't promise that an email will be delivered, will look the same in
every email program, or will reach an inbox rather than a spam folder.**

## Limit of liability

**To the fullest extent the law allows, and whatever a claim is based on (contract, negligence or
anything else):**

- **neither of us is liable to the other for lost profits, lost revenue, lost data or any
  indirect, special, incidental, consequential or punitive damage; and**
- **our total liability to you for everything connected with Livery, for all claims together, is
  limited to what you paid us in the 12 months before the event the claim is about, or 100 US
  dollars if that is more.**

**These limits don't apply to what you owe us for a plan, or to what you owe under "If someone
makes a claim because of your emails". Nothing in these terms limits liability that the law says
can't be limited, such as for fraud or deliberate harm.**

## If someone makes a claim because of your emails

If a third party, including a regulator or an email provider, makes a claim against us because of
what you put into Livery, the emails you send, or your breaking these terms, you'll cover our
reasonable costs, including lawyers' fees, and any damages, fines or settlement that result.
We'll tell you promptly and let you run the defence at your cost. You won't settle in a way that
admits fault for us or commits us to anything without our written consent.

## Changes to these terms

We may change these terms. We'll post the new version here with its date, and for a change that
matters we'll email your Account's Owners at least 30 days before it takes effect. The new terms
apply from that date on, not to anything before it. If you go on using Livery after that date,
you agree to them. If you don't agree, you can stop and ask us to delete your Account.

## The law that applies

These terms are governed by the laws of the State of Florida, United States, whatever its rules
on conflicts of law say. Disputes go only to the state and federal courts in Florida, and each of
us accepts those courts' authority, unless the law where you live gives you a right you can't
sign away to bring them elsewhere. Before going to court, each of us will write to the other and
allow 30 days to settle it.

## The rest

These terms, the data processing agreement and what we agree with you by email about your
Account's limits are the whole agreement between us about Livery. Where they disagree, the email
wins on limits, the data processing agreement wins on personal data, and these terms win on the
rest. The privacy policy explains what we do with
personal data; it is a notice, not part of the agreement.

We send notices to the email addresses of your Account's Owners; you send them to
[support@liverymail.com](mailto:support@liverymail.com). What you owe us, and the sections "No
warranty", "Limit of liability", "If someone makes a claim because of your emails" and "The law
that applies", stay in force after the agreement ends. These terms give rights only to you and
us, not to the businesses whose Workspaces you run or to your recipients, except where the data
processing agreement says so.

Neither of us is responsible for failing to do something because of an event outside our
reasonable control, such as an outage at a hosting or network provider, for as long as it lasts.

If a court finds part of these terms can't be enforced, the rest stays in force. Not enforcing a
term once doesn't give it up. You may not transfer this agreement without our consent, except to
a company that takes over your business. We may transfer it to a company that takes over Livery,
including one Andriy Kuktenko sets up to run it. We'll tell you if we do, and from then on that
company, instead of Andriy Kuktenko, is the one you have this agreement with.
