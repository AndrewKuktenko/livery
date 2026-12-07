# An email's Publish review is about that email alone

Amends ADR 0058 and ADR 0074. A manager publishing their first email met a review they couldn't read: a long Added and Changed list ("are those change logs?"), a warning about another email ("why do I have a notification about another email?"), a group called "Worth a look", a greyed Publish with no reason beside it, and a problem worded for a developer ("isn't absolute https (or mailto:/tel:)"). Nothing said whether Publish took this email or all of them.

**The review's checks are the checks of what it would put live.** `POST /v1/checks` takes `only`, the same selection as `POST /v1/publish`, and compiles the same thing that publish would: the live Version with those parts from the drafts, and the first Brand along (ADR 0074). The editor's review sends the selection it would publish. So another email's unfinished draft is no part of the run, as it's no part of the publish, and every error in the run is one the publish would be refused over. Without `only` the run checks every draft, as before (the CLI, MCP).

**An email's review lists that email's checks.** Its errors, and of the warnings the ones a person can act on, the Brand's that show in it included (a see-through logo is checked in the email that shows it). Another email appears only when its problem would refuse this publish too, and the line says why: "Your Brand goes live too, and it would break Welcome", or, with no Brand going along, that the email is live with the problem (a page one of its links goes to has gone, which fails the checks of every publish since the bundle is checked whole). Hiding that line would leave a Publish the API refuses with nothing to explain it. A Brand or Settings › Details publish reaches every live email: it lists every email's errors, and only the warnings the Brand can cause (a see-through image, an email near Gmail's size limit).

**The two groups are "Fix before publishing" and "Suggestions"**, the second with "You can publish without these." A flat list of checks (a preview's, a refusal's) marks each "To fix" or "Suggestion".

**The first publish of an email has no list of changes.** Nothing of it is live to compare with, so the review says "Welcome goes live for the first time", and "Your Brand (logo, colours) goes live with it" when the first Brand goes along. A later publish says its changes in one line of a manager's words ("Subject changed · 2 blocks changed"), with the full before and after behind "See what changed", folded until asked for. The Brand and details changes that go along (ADR 0074's "Also going live") are named once, in the box that takes them ("Also publish your logo and your phone"); they aren't repeated in the list.

**The button says what it does and why it can't.** Beside Publish, "Publishes Welcome only.", or "Publishes Welcome and your Brand, which every live email uses." A Publish that can't be pressed says why in the same place ("Fix 1 problem to publish", "Nothing to publish", "Saving…"), in the review and on the page.

**Check messages are in plain words.** A link's or image's problem says where it goes or comes from and what's wrong with that, naming the link by its words: `the link "Book now" goes to localhost:5295/…, which recipients can't open. Links need to start with https://`. Sizes are in KB. The API's messages changed, not only the editor's wording of them, so the CLI and MCP read the same.

## Considered options

- **Filter the draft-wide run in the editor.** Hiding other emails' checks is easy, but the run's errors on another email's draft and on what's live can't be told apart there, so the list and the publish could disagree.
- **Stop a publish being refused over another live email's problem.** It would keep "an email publishes alone" pure, but a Version's bundle is checked whole (ADR 0012), and a publish that stored a bundle with a known error would break that. The review names the problem instead.
- **Keep the change list on a first publish.** It lists every block and line as "Added": true, and no help to someone deciding whether to publish.

## Consequences

- The review runs the checks again when the "Also publish" box changes, as what would go live changed.
- Rewording a check message is an API change for anyone matching on `message`; `check` and `level` are what to match on.
