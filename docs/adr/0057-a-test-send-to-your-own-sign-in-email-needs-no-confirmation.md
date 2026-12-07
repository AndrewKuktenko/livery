# A test send to your own sign-in email needs no confirmation

ADR 0021 sent a member's test only to one of their own test addresses, and only after that address confirmed a link emailed to it. For a person who has just signed up, that's an email, a link, a Confirm button and a tab to come back to before they see their first email in their inbox: the step that most often lost them (spec #50, story 7). So `POST /v1/test-sends` now also takes the member's own sign-in email as `to`, at once, with no test address and no link. Any other address still needs one of the member's confirmed test addresses, as before.

The route looks the email up from the Member the auth middleware resolved (`auth.listMembers`, by Member ID), so it's the person's own whether they're signed in or a developer key acts for them: an agent can send to its human's sign-in email, and to nobody else's. Comparing is case-insensitive. Everything else is ADR 0021's: one `to`, a strict body, the `[Test]` subject, Livery's test sender, and the same hourly limits per member and per Workspace in `test_mail_log`, which sends to the sign-in email draw on like any other.

The editor's Send test offers the sign-in email first, as "(you)", and "Another address…" opens ADR 0021's confirmation for any other.

(Superseded in part by ADR 0071: the sign-in email takes a test only once an emailed sign-in link proved it (`emailVerified`), else 403 `email_not_verified`, and Send test offers that link. The route reads the email from the principal's person (`auth.signInEmail`), not `auth.listMembers`. The rest stands.)

## Considered options

- **Only a proven sign-in email**: Better Auth sets `emailVerified` once a person has signed in with an emailed link, and a password sign-up proves nothing about the address (the organization plugin's invitations already insist on it). Requiring it would be safer, but a new password sign-up would need the link before its first test, which is the step this removes.
- **A confirmed test address made at sign-up**: the same rule, but one more row per person to keep in step when they change their email, and still no proof.
- **A lower limit for unproven sign-in emails**: a second set of limits for a case the Workspace's hourly limit already bounds.

## Consequences

- Someone who signs up with a stranger's email can't send that address test emails: since ADR 0071 the sign-in email needs `emailVerified`, which only the emailed link sets.
- The MCP `send_test` tool and the CLI's docs say "your sign-in email, once confirmed, or a confirmed test address" (ADR 0071).
- `GET /v1/test-addresses` doesn't list the sign-in email: it isn't a test address, and it can't be removed.
