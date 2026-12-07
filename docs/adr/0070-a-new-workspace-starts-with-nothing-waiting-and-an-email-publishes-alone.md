# A new Workspace starts with nothing waiting, and an email publishes alone, the first time too

Amends ADR 0053, ADR 0056 and ADR 0063. The mid-point review of spec #50 found a new Workspace showing changes nobody made: its Layout and its name were drafts until the first publish, so a manager opened an empty Workspace to "2 changes waiting". And the first email they published took the Brand and the details with it, so "Publish Welcome" also published things they hadn't looked at.

**Before the first Version, the Workspace's starting point counts as live.** It is the shell Layout (`DEFAULT_LAYOUT`) with Livery's default Brand and no details (`startingSource()` in `apps/api/src/versions.ts`). Drafts are diffed against it (`GET /v1/drafts`, `GET /v1/drafts/status`, an Embed editor's status), a Selected publish builds on it, and the first Version's diff starts from it. So a new Workspace has nothing waiting, and publishing that would change nothing is refused (409 `no_changes`), the first time too.

**An email's publish takes that email alone.** Before the first Version it is the email over the starting point, as it is the email over the newest Version after it. The Brand (with the Account's Brand ADR 0063 copied in) and the details stay drafts until they are published from their own pages (`only.theme`, `only.details`), so an email published before them goes out with Livery's default look and empty details. The email's Publish dialog says so when the Brand has changes that aren't live. A publish of every draft (`POST /v1/publish` with no `only`) still takes everything, as the CLI, MCP and the developer's "Publish all changes" do. (Amended by ADR 0074: the email's Publish takes the Brand and the details it shows along, behind one box ticked by default, and the Brand always the first time, while the Theme recipients get is the one the Workspace started with. Other emails' drafts still never go along.)

**The name isn't a draft.** It is the Workspace's own (ADR 0056) and not a Source path: `compileDraft` puts the name as it is into every bundle it compiles, so emails read the current name from the next publish of anything. Renaming a Workspace is therefore never a change waiting, wherever it's renamed. The other details stay drafts.

## Considered options

- **Publish a Version when the Workspace is made.** It would make the starting point an ordinary Version, but a Version names a Member who published it, and a new Workspace has none (the Account manages it). It would also renumber every Version and give every Workspace's history a first entry nobody made.
- **Keep the starting point out of the drafts by leaving the Brand and details out of the diff until the first publish** (ADR 0053's way, without showing them). The first email published would still take them along, unseen.
- **Keep the name a draft.** A new Workspace would start with one change waiting, and a rename in the Account area would leave a change on Settings › Details that nobody there made.

## Consequences

- A developer's custom Layout made before the first publish is a change waiting until "Publish all changes" puts it live; an email published before then uses the shell Layout.
- A rename reaches a recipient only once something is published after it; the preview shows it at once.
- A common email published into a Workspace (ADR 0060) shows that Workspace's Brand and details as they are live there.
