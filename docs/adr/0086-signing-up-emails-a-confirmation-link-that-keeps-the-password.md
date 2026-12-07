# Signing up emails a confirmation link that keeps the password, and tests go to the Workspace's people

Supersedes ADR 0071 in part: its "the proof is the emailed sign-in link" for a signed-up person confirming their own email, and the wording that came with it. ADR 0071's rule stays: a test to your own sign-in email, a Send from Livery and Test connection all need that email proven.

The v3 UX review found the first Send test a dead end. A person signed up with a password, designed an email, pressed Send test and met "Confirm your email… From then on, you sign in with a link we email you": a second email to wait for, and a password they had just chosen taken away.

**Signing up with a password emails "Confirm your email" at once.** The person still lands on Emails; a quiet line there says to open the link and offers to send it again. Signing up never waits on that email or fails with it. Someone who signs up with an emailed sign-in link, or joins by an invitation, is proven already and gets none.

**The link proves the address only in a browser signed in as that person, and keeps their password.** It carries the person, the address and an expiry (24 hours), signed with the API's secret (`GET /v1/email-confirmation?token=`). Opened with that person's session, it marks the email proven and goes to the editor page it was asked from; their password and sessions stay. Opened by anyone else, or signed out, it proves nothing and shows "Sign in to confirm your email". Asking again is `POST /v1/email-confirmation` (signed in), at most 5 an hour for a person, counting the one sign-up sent.

This keeps what ADR 0024 and 0071 guard against. Someone who signs up as `cfo@customer.com` has the session but never sees the link; the CFO sees the link but has no session, so opening it does nothing. ADR 0071 turned down Better Auth's `/verify-email` because the link alone proved the address for whoever had signed up; here the link alone proves nothing. An emailed sign-in link (the sign-in page's, an invitation's) is unchanged: it still proves the address for whoever holds the mailbox and clears an unproven person's password (ADR 0024).

**So nothing says "from then on, you sign in with a link" when confirming.** The magic link's `confirm_email` purpose and its email are gone. The invitation page still says it where it's true (`endsPassword`).

**A test also goes to the other people of the Workspace.** `POST /v1/test-sends` takes the sign-in email of anyone `GET /v1/members` lists (its Members, and its Account's Owners and Admins), once that person's email is proven, with no test address to confirm: they joined the Workspace, so they aren't strangers to it, and a proven address is theirs. `GET /v1/test-addresses` lists them as `people`, without the person asking, and the editor's Send test offers them under "People in this workspace". The hourly limits are the sender's and the Workspace's, as for any test. An unproven person of the Workspace (its password sign-up) isn't listed and is refused, since that address could be anyone's.

## Considered options

- **Send the magic link at sign-up**: no new link, but opening it would clear the password the person chose a minute earlier, and the sentence the review objected to would be true for everyone.
- **Prove the address on any opening of the link, as Better Auth's `/verify-email` does**: ADR 0024's hole.
- **Store the token in `verifications`**: single use, but a new table row to expire for a link that is harmless to open twice (it proves the same address for the same signed-in person).
- **Tests to any address after a warning**: turns Livery's test sender into a way to mail strangers (ADR 0021).

## Consequences

- The link opened in another browser, or after signing out, doesn't confirm: the page says to sign in there and open it again.
- The 5-an-hour cap is kept in the API process's memory, per address, and only the last hour's sends are kept. So a restart forgets it, and each instance of the API counts its own: with N instances an address can get up to 5 × N an hour. The cap exists so an impostor's "Send it again" can't flood a stranger; that bound is still small, and a shared count would cost a table. Every send goes through it, the one sign-up makes included.
- The page a link lands on is a path of the editor: `POST /v1/email-confirmation` refuses a `redirect` that a browser would resolve to another site (`//host`, `/\host`, a tab or line break after the first `/`), the link's reader checks it again, and opening the link compares the landing page's origin with the editor's.
- A person of the Workspace can be sent up to the sender's hourly limit of tests without having asked for them.
- The dev API and the e2e suite still prove their seeded people directly (`POST /dev/proven-emails`).
