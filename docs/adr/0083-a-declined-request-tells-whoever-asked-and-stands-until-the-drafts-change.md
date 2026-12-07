# A declined request tells whoever asked, and stands until the drafts change

The v3 app review found that a Manager's Decline on an email was one click with no reason, and the Editor who asked never heard of it: their page went back to "Ask a Manager to publish" as if nothing had happened.

**A fifth kind of Notification, `request_declined`.** Rejecting a Member's Publish request (`POST /v1/publish-requests/{id}/reject`) tells that Member "<Name> declined your change to <email>", with the Manager's note (the request's `reason`) quoted when there is one, through the same path as `change_live` (ADR 0065): `notification-events.ts` after the route's transaction, batched per person and kind, with its own switch on "You" → Notifications ("Your requests are declined"), on until turned off. A Manager who declines their own request (their agent's) is told nothing. An Embed editor isn't a Livery person, so the embedded editor goes on showing them the rejection, as before.

**The decline stands while the drafts are what was declined.** `GET /v1/publish-requests` already said which of a pending request's paths changed since it was made (`editedSince`); it now says so for a rejected one too. The editor shows "Declined by <name>: <note>" on the part's page and in the list of emails while the newest request for that part is rejected and `editedSince` is empty. Editing the part, or asking again (which makes a newer request), ends it. Nothing is stored for this: the request's snapshot and the drafts decide it.

**The editor asks before declining.** Decline opens a small dialog with an optional note; nothing is declined until "Decline request". The API is unchanged (`reason` was always optional).

**A second ask notifies again.** Asking again after a decline is a new pending request, and `publishRequested` runs for it as for the first. It was already so; a test now holds it. The 10-minute batching of ADR 0065 still applies, so a second ask within 10 minutes of the first email arrives in the next batch.

## Considered options

- **Reuse `change_live` for declines**: no new switch, but its batched subject ("3 of your changes are live") would be false, and someone may want one and not the other.
- **A `declinedSeenAt` column the Editor dismisses**: one more thing to store and click. The decline is about particular drafts, and they already say when it stops applying.
- **Require a note**: a Manager declining an obvious mistake shouldn't have to write one.

## Consequences

- Listing requests reads the drafts whenever a rejected request is in the page of results, not only a pending one.
- A rejected request whose drafts were discarded (`discardChanges`) never shows as declined: its drafts no longer hold what was asked.
