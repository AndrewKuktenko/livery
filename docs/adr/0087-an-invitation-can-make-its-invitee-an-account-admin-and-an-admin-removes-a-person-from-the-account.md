# An invitation can make its invitee an Account admin, and an Admin removes a person from the Account

Two things Account › People couldn't do in one step (ADR 0048 gave it roles for people already there):

**Add an Account admin who isn't in the Account yet.** An Owner had to invite the person to some Workspace, wait for them to join, then find them in People and choose "Make account admin". Now an invitation may carry `accountRole: "admin"` (`invitations.account_role`): joining with its link, or accepting it signed in, adds the invitee's Account membership as an Admin beside the Workspace membership the invitation makes anyway. Only the Account's Owners and Admins, signed in, send one (`POST /v1/invitations` answers 403 otherwise); its email says "as an account admin", and it's listed as one while it waits. Someone who already has an Account role keeps the one they have. "Add account admin" in the editor asks for an address only: a person already in the Account is made an Admin at once (`PATCH …/people/{userId}`, as before); anyone else gets this invitation, to the Account's first Workspace as a Manager.

**Remove a person from the Account.** `DELETE /v1/accounts/{accountId}/people/{userId}` takes away their Account role and their membership of every Workspace in the Account, with the test addresses those memberships held. Owners and Admins may; only an Owner removes an Owner; the last Owner stays (`last_owner`); no one removes themselves (`yourself`), so an Account is never left by accident. Their sign-in, their own Account and what they made stay. The Account's audit log says "Removed <person> from the account".

The people list now carries each person's name when they gave one (as a Workspace's members list does), so the editor shows the name with the address beneath.

## Considered options

- **An invitation to the Account itself, with no Workspace.** Invitations, their links and their landing page are a Workspace's (ADR 0075); a second kind would need all of it again. An Admin reaches every Workspace anyway, so which one the invitation names doesn't matter to them.
- **Owner invitations.** Making an Owner stays a second, deliberate step by an Owner, for someone who has joined.
- **Removing a person only Workspace by Workspace.** That's what existed: a person in five buildings took five visits, and their Account role a sixth.

## Consequences

- The invitation leaves the new Admin a Manager's membership of one Workspace as well. Taking their Account role away later leaves them that membership, as for anyone promoted from a Workspace.
- Developer keys the removed person made stop working with their memberships, as when a Member is removed.
- An Account admin's invitation makes an Admin only while whoever sent it still has an Account role: joining or accepting it after they lost theirs is refused ("…the person who sent it no longer manages the account. Ask the account's owner for a new invitation."). Sending one again keeps the Account role, and only an Owner or Admin may.
- Removing a person is one transaction: their Account role, their memberships and test addresses, and every waiting invitation in the Account that they sent or that was sent to their address (cancelled), so nothing of theirs lets anyone in afterwards.
- The Account's audit log says "Invited <address> to <workspace> as an account admin" for such an invitation.
