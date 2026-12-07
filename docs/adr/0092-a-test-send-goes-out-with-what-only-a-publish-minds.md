# A test send goes out with what only a publish minds, and says what that is

A test send rendered the drafts as a preview does (ADR 0021), through `compileBundle`, where any error-level check fails the compile (ADR 0012). So Send test on a draft with an image still missing its description was offered, then refused, with the check's own message (`an image (Element "el_…") has no description … "el_….alt" Slot`). A manager sends a test to see an email they haven't finished; the things a publish holds back are exactly what they're in the middle of.

**A test send is refused only where no email can be made.** `canSendTest(code, checks)` in `@livery/contract` is the rule: the drafts compiled (`checks_failed`; every other code, `liquid_*`, `missing_default_locale`, `compile_failed`, is a draft with a Template left out of the bundle), and none of the errors is a `design` (a Body design the email can't be built from: it would go out without it) or a `sender` (a name or address a mail server would refuse, and an Embed editor's test carries the Theme's sender name in its From). Every other error (a missing description, a link that isn't https, an empty subject, a detail the example lacks, the size) is the publish's to mind.

**Never with an address that could harm whoever opens it.** Some `urls` errors aren't an unfinished draft's: a link that names a scheme other than the web's, mail's or the phone's (`javascript:`, `data:`, `vbscript:`; read as a browser reads it, so capitals, a tab inside the word or spaces before it don't hide it), an image from anything but `https://` (`http://` included: anyone on the way can read or replace it), and a background image's address that would end its own CSS `url('…')`. Those checks carry `unsafe: true` (`isUnsafeAddress` in `@livery/compile`), and `canSendTest` refuses any error that does: no test send and no preview, `unfinished` or not, goes out or renders with one, in a text's link, a button, an image, a Box's background or a block only some readers see. The refusal is the usual 422 with the plain sentence and the checks; the check's message says the link "isn't a web address and could harm whoever clicks it". A link to `http://`, an address with no scheme or an empty one is still only unfinished.

**The test says what they are.** `TestSend` has `checks`: every result of the compile for that email, errors included. The dashboard lists the errors under "Sent a test to …" in the Publish review's words, each opening its block.

**A refusal is one plain sentence and the checks.** 422 with the publish's `code`, `checks` as they are, and `message` "This email has N problems to fix before a test can be sent." (or, for `render_failed`, that the email couldn't be put together): no Element or Slot ID in it, since the dashboard and the embed show it.

**The preview can show the same email.** `POST /v1/preview` takes `unfinished: true`: it renders what a test send would send, with those errors among its `checks`, and still fails with 422 where a test would be refused. The dashboard's previews ask for it, so the Inbox view and Send test show the draft as it is now, with what's to fix above it, and Send test is offered exactly when the preview rendered: where it failed, the button is disabled and says "Fix N problems first" over the same list. Without the flag a preview is as before: every other client (the CLI, MCP, the embed) reads its 422 as "a publish would refuse this".

**The compile option.** `CheckOptions.problemsReturned`, set by test sends and by a preview asked for an unfinished draft: `compileBundle` returns the bundle with its error checks instead of throwing, where `canSendTest` allows. A check run and a publish never set it. `starter_text` stays out of both (ADR 0084).

**An empty Image block is one problem, and compiles to nothing.** An image Element whose `src` is empty or still the `https://` the designer starts it with was two errors (no description, and "an image comes from https://, which mail apps won't load"), the second tied to no block. It's now one `urls` error on its Element, "an Image block is empty: add a picture or delete it", and the email is compiled without it, so a test shows no broken image.

An Embed editor's test send follows the same rule. A common email's Send test (ADR 0060) compiles through the Starter preview and is unchanged; its `checks` are empty.

## Considered options

- **Let every preview through**: one behaviour, but `livery preview` and the MCP preview are how a developer or an agent learns a publish would be refused. An opt-in flag keeps that.
- **Disable Send test whenever "Fix before publishing" has items**: nothing shown as possible is refused, but a new email couldn't be tested until it was finished, which is when a test matters least.
- **Classify in the editor alone**: the API would still refuse API and MCP callers, and the two would drift.

## Consequences

- A test can arrive with a blank where a detail is missing, or an empty subject (`[Test] `). The list under the result says so.
- A new error-level check sends in a test unless it's added to `TEST_SEND_STOPPERS` or marks its findings `unsafe`.
- An image still on `http://` stops Send test and the designer's previews until its address is https.
- `TestSend.checks` is required: clients that parse the response strictly need the new contract.
- The embedded editor's Send test lists a sent test's problems too, under "Sent as it is now. Fix these before publishing:" (`sentWithProblems` in its messages), and a refusal's under its plain sentence. It shows each check's own message; it doesn't open the block, as the dashboard's list does.
