# Livery is free and open source

Supersedes ADR 0123 (Owners pay for a plan through Stripe) and amends ADR 0054 and 0116. On 2026-12-07 the owner decided to make Livery completely free and open source: the code is published on GitHub under the **GNU Affero General Public License v3.0** (`LICENSE`), and the hosted Livery at app.liverymail.com takes no payments.

## What changes

- **No billing.** Stripe's checkout, billing portal and webhook are removed, with `account_billing` (migration `free_and_open_source`), the `manageBilling` permission and the `STRIPE_*` variables. Deleting an Account no longer cancels anything first. Stripe keeps its own record of past payments and invoices.
- **One plan people sign up to: Free.** 5 Workspaces, up to **10 emails in each Workspace**, any number of editors, and built-in sending of 3,000 emails a month and 100 a day (unchanged: built-in sending costs Livery money per email).
- **Accounts that paid keep their plan**, free from now on. The migration makes sure `brand`, `team` and `platform` never allow less than Free (at least 5 Workspaces, no editor limit). The owner cancels their Stripe subscriptions by hand.
- **More than Free allows** is asked for by email (support@liverymail.com) and set by an operator with the plan script, as before ADR 0123; or Livery is self-hosted, where the operator defines whatever plans they like. Every limit's refusal says so.

## Emails count per Workspace

ADR 0116 counted emails per Account so that paid tiers read the same way. With one free plan and five Workspaces, "10 emails per Workspace" is what people expect: a Workspace is a business, and one business's emails shouldn't use another's room. So `checkTemplateRoom` counts:

- **A Workspace's own emails in that Workspace** (`templates` rows with no `common_template_id`), under an advisory lock per Workspace;
- **The Account's common emails among themselves**, under a lock per Account, against the same number;
- **A Workspace's copy of a common email never**, and a common email's publish is never refused, as before.

The Plan page still shows the Account's total, with the limit said as "Up to 10 in each workspace".

## Editors

Free has no editor limit. The mechanism of ADR 0116 stays for plans an operator defines with `--editors`.

## Considered options

- **MIT or Apache-2.0.** More permissive, but anyone could run a closed copy as a competing hosted service. AGPL keeps changes to a hosted Livery open, as Plausible, Cal.com and Listmonk do.
- **Open core (paid hosted tiers on open code).** Kept the revenue, but the owner chose "100% free" as the positioning for launch.
- **Removing every limit on the hosted Livery.** Built-in sending and storage cost money; the limits keep the hosted service affordable, and self-hosting has none.

## Consequences

- The site's pricing page says Livery is free, with a Compare, an Alternatives and a Support page, and links to GitHub asking for a star.
- The Terms and the privacy policy no longer mention payments or Stripe.
- The business plan's revenue model (`business/`, DECISIONS.md "Pricing") no longer applies; the hosted service is paid for by the owner and by sponsors (GitHub Sponsors).
