# Owners pay for a plan through Stripe, which sells on Livery's behalf

**Superseded by ADR 0124** (2026-12-07): Livery is free and open source and takes no payments. The code this describes was removed.

Amends ADR 0054, under which a plan was only ever set by an operator: "Livery has no billing yet, but it will". Until 2026-11-25 a paid plan was asked for by email and switched on by hand, and the site, the Terms and the privacy policy all said "no checkout yet". The owner opened a Stripe account for Livery that day, as an individual in the United States, and decided the two things this records.

**An Account's Owners pay for Brand, Team or Platform by card, monthly or yearly, and the payment sets the Account's plan. Stripe is the seller.** Livery uses Stripe's Managed Payments: Stripe (under its name Link) is the merchant of record, adds and remits sales tax and VAT in the countries it covers, handles fraud and disputes, and sends receipts and invoices. It costs 3.5% of each payment on top of Stripe's processing fee. The owner chose it over selling directly because Livery is one person with no tax registrations, and its first customers may be anywhere; the cost is that the buyer's receipt and card statement name Link (`LINK.COM* LIVERYMAIL.COM`), and that Stripe may refund a payment within 60 days without asking.

**The first version sells flat prices only.** `PAID_PLANS` in `@livery/contract` holds each plan's monthly and yearly price in US dollars (29/290, 59/590, 249/2,490: a year costs ten months). Platform's Workspaces beyond the 25 it includes stay "write to us", set by hand with the plan script as before; nothing meters Workspaces.

## How a payment becomes a plan

**From the site.** The pricing page's "Choose Brand", "Choose Team" and "Choose Platform" buttons open the editor's `/plan`. It sends someone signed in to the Plan page of the Account they own (else the first they help run), and a visitor to sign up first and then there. A payment belongs to an Account, so there is no checkout on the site itself.

**Checkout.** `POST /v1/accounts/{accountId}/billing/checkout` (`{ plan, interval }`, an Owner, signed in) creates a Stripe Checkout Session in `subscription` mode for the plan's price, with `managed_payments[enabled]=true`, and answers its URL; the editor sends the browser there. The session names the Account twice: `client_reference_id`, and `subscription_data.metadata.account_id`, which every later delivery about the payment carries. The paying Owner's email address is given to Stripe as the customer's (`customer_email`), which the checkout page shows fixed; an Account that paid before is the same Stripe customer again. An Account that pays already is refused (409 `already_paying`): it changes plan in the portal. The checkout page takes a promotion code (`allow_promotion_codes`): a discount is a coupon and a code the operator makes in Stripe's dashboard, and Livery holds nothing about it. Added on 2026-11-25 so the owner could buy a plan in production for $1; the page shows "Add promotion code" to everyone.

**The webhook.** Stripe posts to `POST /webhooks/stripe`, outside `/v1`: it takes no Livery credential, only Stripe's signature over the body's exact bytes (`Stripe-Signature`, HMAC-SHA256 with the endpoint's secret, at most 5 minutes old). On `checkout.session.completed` and every `customer.subscription.*` event Livery **reads the Stripe subscription from Stripe** and follows what it holds now, so a delivery that comes late, twice or out of order can't put an Account on a plan it no longer pays for:

- `active`, `trialing` or `past_due` (Stripe is trying a failed payment again): the Account is on the plan the price's lookup key names (`livery_team_yearly`), and `account_billing` records the plan, the interval, when it renews or ends, and whether a payment is being retried.
- `canceled`, `unpaid`, `incomplete_expired` or `paused`: the Account is on Free, if that Stripe subscription is the one it was on. An unfinished checkout, an older payment's ending and an ending delivered twice change nothing, so a plan Livery set by hand since is left alone.
- No Account in the metadata, or a price that isn't one of Livery's: acknowledged and ignored.

A failure while following a payment answers 500, and Stripe delivers it again (for up to three days). The handler changes state to match Stripe's, so handling a delivery twice is harmless and no delivery IDs are kept.

**Moving to Free removes nothing**, as with any smaller plan (ADR 0054, 0116): the Account keeps its Workspaces, emails and people, and only new ones are refused.

**The billing portal.** `POST /v1/accounts/{accountId}/billing/portal` answers a Stripe billing portal session for the Account's customer: change the card, switch between the three plans (with proration), cancel at the end of the paid period, read invoices. An Account that never paid has nothing there (409 `nothing_to_manage`); one whose plan ended keeps its invoices.

**Deleting an Account cancels what it pays for first.** `DELETE /v1/accounts/{accountId}` cancels the Stripe subscription at once; if Stripe can't be told, nothing is deleted (503 `billing_unavailable`), so nobody goes on being charged for an Account that's gone.

**What Livery holds.** `account_billing` (isolated by Account, like every Account table): Stripe's IDs for the customer and the subscription, the plan and interval, the renewal or end date, and the retry flag. No card, no billing address, no invoice. `GET /v1/accounts/{accountId}/billing` answers the plans on offer (only those with a row in `plans`, with what each includes), who the seller is, and what the Account pays for; the Plan page shows it.

## Setting it up

- **Off by default.** `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` switch it on (`billing-env.ts`); with neither, the Plan page says to write to Livery, and checkout answers 503. One without the other refuses to start. `LIVERY_STRIPE_MANAGED_PAYMENTS=off` would sell directly instead; the Terms and the site describe Stripe as the seller, so it stays on.
- **The plans in Stripe** are made by the operator script `src/set-up-billing.ts` (`setUpBilling`): a product per plan with the tax code for software as a service for business use, a monthly and a yearly price each under a lookup key, and the billing portal's configuration. Every price is marked as before tax (`tax_behavior: exclusive`): the Terms say prices don't include taxes, and left unsaid Stripe would include the tax in the price for a buyer it shows another currency to. The API finds prices by lookup key, so a price changes by changing `PAID_PLANS` and running the script again: the new price takes the key, and whoever pays the old one keeps it until they change plan.
- **The plans' rows** (`plans`) are still the operator's (`src/set-plan.ts`); `PAID_PLAN_DEFINITIONS` records what production's are, and the dev API defines the same.
- **Stripe's API is called with `fetch`**, form-encoded, with the API version pinned (`stripe.ts`), as the send adapters call their providers: four endpoints didn't need an SDK, and the tests fake Stripe through the same `fetch`.

## Checked against Stripe's sandbox

On 2026-11-25, with Managed Payments active, a local Livery reached the Livery sandbox through the Stripe CLI (which holds the key), with `stripe listen` forwarding the webhook:

- `setUpBilling` made the three products, six prices and the portal configuration, and made nothing on a second run.
- An Owner chose Team on the Plan page, paid on Stripe's checkout page ("Sold through Link") with the test card, and came back to "This account is on the Team plan" with the next payment's date. Stripe's subscription carried `managed_payments.enabled` and the Account's ID.
- In the billing portal, switching to Platform took effect at once, with the difference added to the next invoice, and the Plan page followed; cancelling kept the plan and showed the date it ends.
- Ending the Stripe subscription outright put the Account on Free, with the portal still reachable for its invoice.

Not checked there: a failed renewal (Stripe's retry schedule can't be hurried in a browser), and deleting an Account that pays, which the tests cover against the fake.

## Considered options

- **Selling directly, with Stripe Tax**: no extra 3.5%, and receipts in Livery's name; but registering, filing and remitting tax in each place a threshold is passed would be the owner's, by hand. It is one environment variable away if that changes.
- **Trusting the delivery's own snapshot of the subscription**: one request fewer per delivery, but Stripe doesn't promise order, and an old `created` after a `deleted` would give a plan back.
- **Storing delivery IDs to skip repeats**: unnecessary while handling is a read of Stripe's current state.
- **Metering Platform's extra Workspaces now**: it needs a decision on what counts (every Workspace, or those with a published email) and a tiered price; no customer needs it yet.
- **Refusing to delete an Account that pays** until its Owner cancels: simpler, but the Terms say an Owner can delete the Account, and they shouldn't have to visit Stripe first.
- **A plan change inside Livery's own page**: the portal already does it, with proration and the invoice.

## Consequences

- The Terms, the privacy policy, the pricing page and the Security page change with this: Stripe is the seller, cancelling is on the Plan page, a failed payment moves the Account to Free when Stripe stops retrying, and Stripe is named among the companies that handle data (the payer's, not Accounts': it is not a sub-processor under the DPA).
- The owner activates Managed Payments in Stripe's dashboard and creates the webhook endpoint there; docs/runbook.md, "Paid plans", has the steps and the restricted key's permissions.
- How long Stripe retries a failed payment, and that a subscription is cancelled when it stops, are Stripe dashboard settings; the runbook says what they must be.
- A payment for a plan with no row in `plans` would fail in the webhook (and be retried), so the offer lists only plans that have one.
- The Audit log doesn't record a plan changed by payment, and no email of Livery's announces it: Stripe's receipt does. Both are worth adding once someone asks.
