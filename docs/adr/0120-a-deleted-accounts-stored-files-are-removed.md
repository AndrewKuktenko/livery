# A deleted Account's stored files are removed

Amends ADR 0075 and ADR 0020. Under ADR 0075, deleting an Account removed its rows and left its published bundles and uploaded images in storage, "unreachable (both are keyed by a Workspace that no longer exists)". Bundles were unreachable; images were not: they sit in a public bucket, and anyone with an image's address could still open it. The privacy policy, the terms and the data processing agreement published on 2026-11-23 promise that these files go within 30 days of the Account's deletion without anyone asking (the owner's choice that day, after a review found the gap against GDPR Art. 28(3)(g)).

**The worker removes them, after the rows.** `DELETE /v1/accounts/{id}` deletes the rows as before, then sends one job, `stored-files-remove`, with the Account's ID and the IDs of the Workspaces it had (`apps/api/src/stored-files.ts`). The job lists and deletes every object under each ID's prefix (`<id>/`) in both buckets: bundles and manifests in the private one, images in the public one, the Account's own images among them. Removing after the rows means a refusal earlier in the request (SES keeping a sending domain, ADR 0075) leaves the Account whole, files included.

**It tries again.** A failed try waits a minute, then twice as long each time, eight times (about four hours). What an earlier try removed is skipped. Each failure logs the IDs (`{"job":"stored-files-remove","owners":[…],"error":…}`), and so does a job that can't be queued at all (`{"storedFilesLeft":{…}}`): after the rows are gone, the log is the only place that still knows whose files these are, and the 30 days promised leave time to remove them by hand (`docs/runbook.md`).

**A prefix is an ID, whole.** `ownerPrefix` refuses anything that isn't a UUID before any request is made: an empty or partial prefix would match other Accounts' files, or every file in the bucket.

## Considered options

- **Remove the files inside the request.** One Account can hold thousands of objects (every Version of every Workspace); the request would time out, and a failure halfway would leave files that nothing would ever retry.
- **Remove the files before the rows.** If the rows' deletion then failed, a live Account would be left with no bundles, and its apps would stop sending.
- **A table of removals still owed**, as common emails' removals have (ADR 0085). It would outlive pg-boss's retries, but needs an operator-owned table for something the log and 30 days already cover.
- **A lifecycle rule on the bucket.** R2 can expire objects by age or prefix, not by "its Workspace is gone".

## Consequences

- ADR 0020's "its URL stays valid in every email ever sent" now ends with the Account: emails it sent before show broken images after it is deleted.
- Cloudflare's cache may go on serving an image it already holds until its entry expires (the images host has a long edge TTL, since an image's address names its content). Purging by address needs a Cloudflare API token the API doesn't have; it is left for when someone asks.
- Files of Accounts deleted before this change stay until removed by hand; their IDs are in the API's log (`accountDeleted`).
- The R2 token already allows it: "Object Read & Write" covers listing and deleting.
- A single Workspace still can't be deleted in the product, so nothing removes one Workspace's files.
