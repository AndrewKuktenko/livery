# Plans set an Account's monthly allowance, daily cap and Workspaces, and an operator sets them

Built-in sending (ADR 0051, 0059) spends Livery's money and Livery's sending reputation on every email, so an Account needs limits that don't depend on whether it behaves. Livery has no billing yet, but it will, and the limits should already be the ones billing changes later. This records what a plan is, how sends are counted against it, and who changes it.

## A plan is a row, and an operator sets it

`plans` holds each plan's **monthly allowance** (built-in sends a UTC calendar month), **daily cap** (built-in sends a UTC day) and **number of Workspaces**. `accounts.plan` names one, with a foreign key. The migrations define **Free**: 3,000 a month, 100 a day, 1 Workspace. Signing up puts the Account on Free.

The operator script `set-plan` (`src/set-plan.ts`, docs/runbook.md "Change an Account's plan") defines a plan (`define <plan> --monthly --daily --workspaces`; defining it again changes it for every Account on it) and puts Accounts on it (`assign <plan> <account-id>...`). No route changes a plan. The `plans` table is readable in every transaction and writable only in `asOperator()` (`db/client.ts`), which sets `app.operator_scope`; the `plans_operator` policy checks it.

Every number comes from the Account's plan row, with nothing hard-coded beside it. The dev API and the test harness define a `development` plan (100,000 a month, 10,000 a day, 100 Workspaces) with the same `definePlan` and sign people up on it (`AuthSettings.newAccountPlan`): the reference app, the e2e seed and most tests make more Workspaces than Free allows. Tests of Free itself pass `accountPlan: "free"` to the harness. The dev API's `POST /dev/plan` runs the script's two steps, so the e2e suite can put an Account on a small plan.

## Counting

Built-in sends count per **Account** per **UTC calendar month**, so making more Workspaces doesn't make more allowance. The count is the `sending_events` rows of kind `sent` that built-in sending's reserve step already writes (ADR 0059), under the same per-Account advisory lock, so two sends can't both take the last place. A send SES refused gives its place back. Emails from a Workspace's own verified domain count too: they're still Livery's SES and Livery's cost.

In that reserve step, in order:

1. Paused (ADR 0059): 409 `sending_paused`.
2. This month's sends reached the allowance: **429 `quota_reached`**, logged in the Sent log as `refused`, and nothing is counted.
3. Today's sends reached the plan's daily cap: 429 `daily_cap_reached`, worded as the plan's.
4. From Livery's address, today's reached the 100 a day until a domain is verified (ADR 0059): 429 `unverified_domain_cap_reached` (`daily_cap_reached` until the v3 final review, #77, gave it its own code so the editor can say which), saying to verify the domain. On Free this never comes before step 3, so the refusal doesn't promise that verifying helps.

**What doesn't count:** Provider and App sending, a test key's sends (they go to the Test inbox) and test sends never reserve a place.

## At 80%

The send that brings the month's count to 80% of the allowance (rounded up) emails every Owner through Livery's own mail (`Mailer`, the dev outbox in development), with the count, the date it starts over and a link to the Plan page. `accounts.allowance_notice_at` records it, so it goes once a month; it's set in the reserve transaction, and the email goes after it commits. If Livery's mail fails, the customer's send still goes out.

The in-app notice needs no state: `GET /v1/accounts/{accountId}/plan` (Owners and Admins) answers the plan, this month's and today's sends, the Workspaces, and `notice` (`near_allowance` from 80%, `allowance_reached` at 100%). The editor's Account area shows a bar above every page while there's a notice, and the Plan page shows the month as a usage bar.

## The Workspace limit

Creating a Workspace in an Account that has as many as its plan allows answers **409 `workspace_limit_reached`**. The check is in `createWorkspace` (workspaces.ts), inside the transaction that inserts it, under an advisory lock per Account, so every way of creating one is covered. Moving an Account to a smaller plan doesn't remove Workspaces; it only stops new ones.

## Considered options

- **Plans in code, not a table**: simpler, but changing a plan's numbers would be a deploy, and billing will want rows to point at.
- **A separate counter table per Account and month**: one row to read, but it would duplicate `sending_events`, which built-in sending already writes under the lock, and two counts can drift.
- **Counting the Workspace limit only in the route**: the dev seed, sign-up and later platform routes create Workspaces too.
- **Raising Free's Workspaces in development** instead of a separate plan: the editor would show a Free that isn't production's, and tests of Free's limit would need it changed back.
- **Owner email at 100% too**: the 80% email already says what happens at 100%, and every refused send says why.

## Consequences

- An operator moves Accounts between plans by hand until billing exists. Staging's smoke test makes a Workspace per run, so its Account needs a bigger plan (docs/runbook.md).
- The daily-cap refusal now has two wordings under one code; apps that check the code don't change.
- Every built-in send takes the per-Account lock, not only those from Livery's address.
