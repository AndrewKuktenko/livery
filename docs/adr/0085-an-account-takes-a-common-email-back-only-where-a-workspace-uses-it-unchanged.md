# An Account takes a common email back only where a Workspace uses it unchanged

ADR 0060 left every copy in place when an Account unticked a Workspace or deleted a common Template: the copy became the Workspace's own email, live as it was. An Admin who published one by mistake, or to the wrong Workspaces, had no way to retract it: taking Workspaces off "Goes to" or deleting it left a live copy in each, said by one grey line.

**The Admin chooses, when copies exist.** `PUT …/common-templates/{id}/targets` takes `remove` (false unless given), and `DELETE …/common-templates/{id}` takes `?remove=true`. Without it nothing changes from ADR 0060: each Workspace taken off keeps its copy as its own email. The editor asks on Save and on Delete, whenever a Workspace that would be taken off has a copy: "<N> workspaces will keep their copy", with "Remove it from them too".

**Removing takes only copies that are still the Account's.** For each Workspace taken off:

- a copy in `common` mode ("Using <Account>'s email") was never changed there, so nothing of the Workspace's is lost: its Template and drafts are deleted, as `DELETE /v1/templates/{key}` deletes an email (ADR 0064), and a job (`common-template-remove`, one per Workspace, retried like the fan-out) publishes that removal, a Selected publish of the key alone, by the Admin who asked. From then on the Workspace doesn't send it: a send of its key answers as for any email that doesn't exist;
- a copy in `own` mode ("Your version") is the Workspace's work. It always stays, as its own email with the link cleared, whatever the Admin chose.

The copy is read locked (`for update`), so a first edit in the Workspace (`markOwnVersion`) either lands first, and the copy stays, or finds the email gone.

**A removal that fails is still a deleted email.** The drafts go in the Admin's request; only the publish is the worker's. If every try fails, the email stays live until that Workspace's next publish of anything, which leaves it out (ADR 0064). The job does nothing when the Workspace has made an email under the same key meanwhile: that email's own publish decides.

**A new common email starts with no Workspace ticked** under "Only the ones I choose" in the editor (it used to tick them all), so choosing a few never begins from everyone.

## Considered options

- **Always remove on untick or delete.** A Workspace's own version is its Managers' work, and ADR 0060 promises the Account never overwrites it.
- **Remove own versions too, when the Admin says so.** The same promise; an Admin who needs it gone asks the Workspace's Manager, who can delete an email of their own.
- **Keep the removed copy as a draft only (unpublish, keep the Template).** The Workspace would be left with an email page for something its Account took away, which publishes again with one click.
- **Publish the removal inside the Admin's request.** A hundred Workspaces would hold the request for minutes (the same reason ADR 0060 fans out). Unticking Workspaces still fans out; deleting the common email is the one exception, below.

## Consequences

- Apps that still send a removed email's key to that Workspace get the error for an unknown email. The confirmation says so.
- The Workspace's Version history shows the removal as a publish by the Admin.
- The Sent log, test sends and alerts keep their rows for the removed email (ADR 0064).
- A removal is written down (`common_template_removals`) in the transaction that deletes the copy's drafts, and forgotten in the one that publishes it, so it can't be lost between the two. The worker records each failed try on it as it does a delivery's. The common email's Workspaces list it until it lands: "Removing it…", then "Couldn't remove it from <workspace>" with Try again (`POST …/workspaces/{id}/retry`, which re-queues a removal as it does a delivery). A removal still waiting after 10 minutes, longer than every retry takes, lost its job (the API stopped before queueing it) and is offered Try again too. Until it lands the email is still live in that Workspace.
- Deleting a common email publishes its removals in the request, not through the worker: once it's deleted no page is left to say one failed. It's deleted only when every removal landed (ones still waiting from an earlier untick too); otherwise it stays, going to no Workspace, and the delete answers 409 `remove_failed` naming the Workspaces ("Livery couldn't remove it from Harbor Lodge, so this common email is still here. Delete it again to try once more."). With many Workspaces the delete takes as long as their publishes do; a request cut short leaves the same state, and deleting again carries on.
