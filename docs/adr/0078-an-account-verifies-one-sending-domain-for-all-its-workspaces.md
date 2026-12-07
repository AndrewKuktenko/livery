# An Account verifies one Sending domain for all its Workspaces

Amends ADR 0059. Spec #50, story 13: "As an Owner, I want to verify our domain… so that built-in sending comes from our own address"; story 30: new Accounts send at most 100 emails a day until their domain is verified. ADR 0059 gave each Workspace its own domain and counted the cap across the Account, so a platform with forty buildings had to verify forty subdomains, and until then they all shared one cap of 100 a day.

**An Account has at most one Sending domain of its own.** `sending_domains` now holds the Account's (`workspace_id` null) beside each Workspace's own, as `provider_connections` does (ADR 0051): `account_id` on every row, at most one per Workspace and one Account-wide row per Account, isolated with `workspaceOrAccountIsolation`, so a Workspace's transaction sees its own row and its Account's. Its Owners set it up on Account › Sending (`/v1/accounts/{id}/sending/domain`: `PUT {fromAddress}`, `POST …/check`, `DELETE`, signed in to change it; its Admins can only `GET` it, and the editor tells them an Owner sets it up), as story 13 says: the domain speaks for the whole company, so it sits with renaming and deleting the Account, with the same SES identity, the same six DNS records and the same checks: the editor while its page is open, and the worker's `sending-domain-check`, whose `pending_sending_domains()` now returns each waiting row's Workspace (null for an Account's) and Account.

**Which From a Workspace uses.** Built-in sending sends from the Workspace's own domain once it's verified; else from the Account's once that's verified; else from Livery's address for the Workspace, as before. Every Workspace of the Account sends from the Account's domain this way, whichever Sending method it chose, as long as built-in sending is what sends: the domain belongs to built-in sending, not to a choice of method. A Workspace's Managers can still verify a domain of their own, which wins for that Workspace (a hotel group's hotels each under their own name). `GET /v1/sending/domain` says which: `sendsFrom`, its own `domain`, and the Account's as `accountDomain`.

**The cap lifts for the Account.** Once the Account's domain is verified, its Workspaces' emails from Livery's address no longer count toward the 100 a day, wherever they come from: the Account has proven it controls a domain, which is what the cap waits for. A Workspace's own verified domain still lifts the cap only for its own sends, as in ADR 0059. The plan's allowance and daily cap (ADR 0054) apply either way.

**One domain, one owner.** The unique index on non-failed domains spans Accounts and Workspaces, so neither can take a domain another verified. A Workspace naming its own Account's domain is told so (409 `domain_in_use`, "your account's domain already"). Deleting the Account removes its domain's SES identity with each Workspace's own.

## Considered options

- **Owners and Admins set it up**, like the Account's Sending method (ADR 0051). An Admin of a platform could then put every client's emails under a new domain; the spec gives that to the Owner.

- **The Account's domain only for Workspaces that follow the Account's Sending method.** A Workspace that picked built-in sending on its own would keep Livery's address and the cap, with no way for anyone to see why. The domain says who the emails are from, which doesn't depend on who chose the method.
- **A subdomain per Workspace under the Account's domain** (`maple-court.riverside.example`): every Workspace would still need its own DNS records.
- **Lift the cap only for sends from the Account's domain.** A Workspace that verified a different domain of its own is unaffected anyway, so the only sends left from Livery's address are ones the cap would still slow, from an Account that already proved itself.

## Consequences

- `BuiltinSendingStatus` gains `accountDomain`, and `SendsFrom.ownDomain` is true for either domain.
- A Workspace's Sending page says when its emails come from the Account's domain, and offers a domain of its own as the less common choice.
