# Invitations are accepted in the editor, after a magic link proves the address

(Amended by ADR 0075: the invitation email's link now carries a secret that proves the address and joins in one click, signed in or not, by redeeming a sign-in link in-process, so the impostor guarantee below holds unchanged. The invitation page names the Workspace and who invited you, and no second email is sent. The flow below remains for invitations sent without a secret.)

An invitation email links to the editor's `/invitations/<id>` page, not to the API. The page is behind sign-in: a signed-out visitor goes to sign-in (or on to sign-up) with `?redirect=` and comes back. Accepting calls `POST /v1/invitations/<id>/accept` as the signed-in person.

Better Auth accepts an invitation only for a verified email (`requireEmailVerificationOnInvitation`, ADR 0010): a password sign-up proves nothing about the address, so anyone could sign up as `cfo@customer.com` and take the CFO's invitation. Livery has no separate verification email. The magic link is the proof: using one marks the address verified. So the invitation page shows "Accept invitation" only to a verified session; anyone else gets "Email me a link", a magic link whose callback is the same invitation page. People who signed in with a magic link in the first place go straight to Accept.

The API needs the editor's origin to build the link: `AuthSettings.editorUrl`, from `LIVERY_EDITOR_URL`, defaulting to the first `LIVERY_EDITOR_ORIGINS` entry (the dev and e2e editors), else `LIVERY_BASE_URL` (production serves the editor on the API's origin, ADR 0017). Magic links still point at the API's `/v1/auth/magic-link/verify`, which sets the session cookie and redirects to the editor URL the editor asked for (Better Auth checks it against the trusted origins).

Better Auth (1.7) goes further when a magic link verifies an address for the first time: it deletes the person's password credential and ends their other sessions, because the password could have been set by someone who never owned the mailbox. So a person who signed up with a password and then confirmed by magic link signs in with magic links from then on. The invitation page says so before they ask for the link.

## Considered options

- **Better Auth's email verification (`/verify-email`) instead of the magic link**: keeps the password, but that is the hole. Someone who signs up with another person's address can get a verification email sent to them; if the owner clicks it, the impostor's session is verified and can accept the owner's invitation. The magic link instead signs in whoever holds the mailbox and revokes the impostor's password and sessions.
- **Drop `requireEmailVerificationOnInvitation`**: simplest, but then an invitation goes to whoever signs up with the address first.
- **Link straight to the API's accept endpoint**: a GET that changes membership, and it can't send an unverified person through the magic link.

## Consequences

- Invitations list (`GET /v1/invitations`) and cancel (`DELETE /v1/invitations/<id>`) are Admin and Owner routes beside invite. Cancelling one makes its link refuse.
- There is no way yet to set a new password after that, and no password reset: people who lost theirs sign in with magic links. The sign-in page says so before it sends a link, and a password sign-in for a person with no password is refused with `SIGNS_IN_WITH_LINKS` ("This email address signs in with emailed links") instead of "Invalid email or password". That tells whoever asks that the address is signed up, which signing up already does. `apps/api/test/auth.test.ts` pins the password-clearing behaviour, so a Better Auth upgrade that changes it fails.
- The invitation page can't name the Workspace before accepting: the email does. Showing it would need an invitation lookup for the invitee, a person route like accept.
