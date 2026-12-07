# Notifications are batched per person and kind, and a person's rows are isolated by their user ID

Spec #50 ("Notifications", #72): a Manager should hear that someone asked them to publish, an Editor that their change is live, a Workspace with its own version of a common Template that the Account updated it, and an Account's Owners that it used 80% of its plan. Each person can turn each kind off, all are on by default, and bursts are batched.

**Four kinds, sent by the routes after they've done it.** `NOTIFICATION_KINDS` (contract `notifications.ts`): `publish_requested`, `change_live`, `common_updated` and `plan_usage`. `notification-events.ts` decides who gets each and what it says, once the route's transaction has ended (Better Auth's reads take a connection of their own):

- "<Name> asked you to publish <email>": a Member's or an agent's pending request (`POST /v1/publish-requests`), or a Tenant editor's (`POST /v1/embed/publish` under an approval policy), to the Workspace's own Managers, never to whoever asked. Its Account's Owners and Admins act as its Managers (`Auth.listManagers`), but they're told only when the Workspace has no other Manager of its own, as a solo person's Workspace has none (amended by #80: a platform's Owner with a Workspace per customer, each with its own Managers, isn't emailed every one of their requests; Waiting for you still lists them in each Workspace). An agent's or assistant's request is the person's. A request an agent publishes at once tells nobody.
- "Your change to <email> is live": approving a Member's request tells that Member, unless they approved it themselves. A Tenant editor isn't a Livery person: the embedded editor shows them their requests instead.
- "<Account> updated <email>": publishing a common Template's revision tells the Managers of each target Workspace whose copy is `own` (`ownCopiesOf`, ADR 0060). Those are the copies the fan-out leaves alone, so it's decided in the Admin's request rather than in the worker, which has no Better Auth. The Account's Owners and Admins aren't told: they made the update, and the Account area shows each Workspace's state.
- "You've used 80% of this month's emails": the send that reaches 80% (ADR 0054) tells the Account's Owners. It used to go through `MailSender` directly; now it takes this path, so an Owner can turn it off. The pause email (ADR 0059) doesn't: a paused Account must be told.

**One button.** Each email is short and plain, from Livery's own mail (`MailSender`, the dev outbox in development and tests), with text and HTML: a subject, a sentence, one button to the page it's about (the email, the Brand, the details, Emails, where Waiting for you lists a request for every change, the Plan), and a footer link to `/notifications`, which the editor sends to "You" → Notifications in the Workspace used last.

**Batching: the first at once, the rest together.** `notifications` holds one row per thing to tell a person, with its kind, the address and what the email says (subject, sentence, its page and the page listing its kind). After inserting it, the request sends that person's waiting rows of that kind as one email, unless an email of that kind went to them in the last 10 minutes (`NOTIFICATION_BATCH_MINUTES`). A row that waits goes in the next email of its kind: the next request's, or the worker's round (`notification-round`, a pg-boss cron every minute; the dev API runs it on a timer). An email of several lists each subject, under "3 changes are waiting for you to publish", with a button to the page that lists them all (or the editor's start, across Workspaces). An advisory lock per person and kind keeps two senders from sending the same rows. Sent rows are kept a day, for the count, then deleted.

**Plain words, and what's still theirs** (amended by the v3 final review, #77). The emails never name an error code ("quota_reached"), and a request asks to publish or decline, as the editor's buttons say. An assistant's name is whatever whoever registered it chose, so it stays out of subjects and is quoted in the sentence, on one line and at most 60 characters. Each row says why the person gets it (`for`: a Manager of a Workspace, a Member of it, an Owner of an Account), and before a person's waiting rows go, those that no longer hold (a Manager demoted or removed since) are dropped.

**Best-effort.** Rows are marked sent before the email is handed to the transport; a refusal is logged and the email isn't tried again. What happened still happened, and the editor shows it (Waiting for you, the email's page, the Plan page).

**A person's own rows.** Settings and notifications belong to a person, across Workspaces and Accounts, so neither `workspaceIsolation` nor `accountIsolation` fits, and only Better Auth may use `authScope`. `personIsolation(user_id)` compares to `app.user_id`, which `withPerson()` sets; `notification_settings` (one row per kind a person changed; none means on) and `notifications` carry it. The worker's round finds who's due through `due_notifications(since)`, a `SECURITY DEFINER` function that returns user IDs and kinds only, as `pending_sending_domains()` does (ADR 0059), and sends each in that person's `withPerson()`.

**Settings are the person's.** `GET` and `PATCH /v1/notification-settings` are person routes, signed in only (no key changes them), the same in every Workspace. Turning a kind off drops what of it was waiting. The editor's "You" menu opens Notifications, one switch per kind.

## Considered options

- **A delayed pg-boss job per batch** (`startAfter` the window's end): exact timing, but the in-process jobs of the dev API and Seam 1 run at once, and a lost job loses the batch. A minute's cron finds whatever is due, whatever happened before.
- **The trailing edge only** (every notification waits 10 minutes): one email per burst, but the common case, one request, would arrive late.
- **Resolve recipients in the worker**: the worker has no Better Auth, and people's emails live only in its tables. The routes resolve them and store the address.
- **Settings per Workspace**: more switches than a manager wants, for the same few emails.
- **Store the settings on `users`**: an auth table, which only Better Auth reads (ADR 0010).

## Consequences

- A notification row stores the person's address and names an email and a Workspace for a day after it's sent.
- Someone who changes their sign-in email gets what was already waiting at the old one.
- A new kind needs its contract name, its wording in `notifications.ts` and `notification-events.ts`, and a switch on the Notifications page; every person gets it, on, at once.
