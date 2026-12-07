# A common email has details of its own

A common email (ADR 0060) holds its details (schema and sample) in its draft and in each revision, but nothing could change them after it was made: its details were its Starter's (Blank's First name). A platform such as Elevated Living needs its own in it: "Package arrived" needs Resident name and Unit, which its app sends. The only way in was to build the email in a Workspace, save it as a template for all workspaces, and start the common email from that.

**The Account's Owners and Admins add, rename and remove them, as in a Workspace's email.** `PUT /v1/accounts/{accountId}/common-templates/{id}/details` (`setCommonTemplateDetails`) stores the draft's schema and sample, as a Template's details write does: examples that don't match are refused (`invalid_sample`), and so is a schema that drops or renames a detail the draft's text still reads (`variables_in_use`, 409). "Still reads" means the draft's subject, preview text and Element text, its synced Account sections' included, since only the draft goes into the next revision. In the editor, every Insert a detail of the common email's designer (the text bar, Subject, Preview text) ends with "Add a detail…", and its ⋯ menu has Details, the Workspace email's dialog (`DetailsDialog`, email-details.tsx).

**They go out with the next revision, as everything in the draft does.** A detail added, changed or removed is a change Publish lists ("Detail “Resident name”"), and makes a draft with nothing else new publishable. A copy that uses the Account's email (`common`) takes the revision's schema and sample with the rest of it (`writeCopy`), so the app can send them and the copy's editor names them and shows their examples. An `own` copy keeps its own details until it chooses Use theirs, like the rest of its version.

**One exception for `own` copies: the details a Locked Element reads.** Every publish of a copy takes the Locked Elements from the newest revision (ADR 0067). If one reads a detail the own version lacks, its publish fails ("uses unit, which its schema doesn't declare"), and the Workspace couldn't fix it, since it can't change that Element. So the delivery of a revision adds to an `own` copy the revision's details its Locked Elements read and it lacks, with their examples (`withLockedDetails`, common-details.ts). It adds nothing else and removes nothing, and the copy stays `own`.

## Considered options

- **Add details only by starting from a template** (the old way): far too roundabout for the Admin, and a detail added later meant starting again.
- **Give every `own` copy the revision's new details**: changes the Workspace's own version beyond what the Account keeps for it, which ADR 0060 rules out. Only the Locked Elements' details are needed to keep it publishing.
- **Refuse a revision whose Locked Elements read a detail an own copy lacks**: a Workspace's choice would block the Account's update for everyone.

## Consequences

- An Admin's app can rely on a common email's details being in every copy that uses it once the revision lands. A copy that is its own version may lack them, and receive the values without reading them.
- Removing a detail is checked only against the draft. A Workspace's own version that still reads it keeps its own definition of it, so its publish is unaffected.
