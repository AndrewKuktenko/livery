# "Ready to send?" checks fetch a design's links from public addresses only

Spec #50 ("Ready to send?", #71) puts one plain list in the Publish review, in two groups: must-fix and worth a look. It's made of publish checks (ADR 0012), so the list, the publish and the Version all say the same thing. A must-fix item is an `error`, which already blocks the publish. A worth-a-look item is a `warning`, which never does. The review runs the checks on the drafts (`POST /v1/checks`), and every check result can name the block it's about (`VersionCheck.element`, an Element ID), so each item links to its block in the designer.

Four checks are new. Three read only the rendered email, with the sample payload, for every entry and locale. `subject_length` warns over 60 characters, where most inboxes cut a subject on a computer; phones cut sooner, which the Inbox preview shows. `preview_text` warns when the email sets none, decided by `inboxPreview()` as the Inbox preview decides it. `spam_words` warns about a subject in capitals (8 letters or more, none lower-case), about "!!!", "$$$" or "FREE" in capitals, and about a short list of phrases spam filters score ("100% guaranteed", "act now", "click here"…). Those are checked in the subject and in each block's text. The list is short on purpose: a warning that's usually wrong teaches people to skip the list. "Images without descriptions" is the `alt_text` check, already an error for an image Element (ADR 0042).

The fourth, `links`, has to ask the internet. A link in a design is fetched: a button's URL, where an image, logo or social icon links, and each `<a href>` in a text or HTML block. The fetch is a HEAD, then a GET when the site answers HEAD with an error. A page that answers 404 or 410 isn't there, and that's must-fix. A site that answers 5xx, can't be found, doesn't answer in 5 seconds, redirects more than 3 times or is a private address is worth a look: the site may be down for a minute, and a publish shouldn't wait on someone else's server. Anything else (a login page's 401 or 403 too) counts as there.

## Which links

Only absolute https links written as plain text are fetched. A link with Liquid is built from the payload (a recipient's own booking page), and the sample's URL says nothing about the real one. mailto: and tel: aren't pages. Placeholder addresses (example.com, .net and .org, and the `.example` domain, RFC 2606) aren't fetched either: no page is meant to be there, and every built-in Starter's button starts on example.com. The Layout's own links aren't checked: since ADR 0049 a design owns the whole email, and a custom Layout is its developers'.

## How it fetches

`fetchPublic` (`apps/api/src/public-fetch.ts`) is the API's one way to fetch a URL that a draft or a person gave it. Preview screenshots load through it too (and Brand from your website did, until ADR 0080 removed it). A draft could name an address inside Livery's network (server-side request forgery), so it only speaks http and https, and it resolves the name itself. Every address must be public (`isPublicAddress`: not loopback, private, link-local and cloud metadata, carrier-grade NAT, multicast or reserved, in either family or IPv4-mapped). It then connects to the checked address, so a second DNS answer can't send the request elsewhere (DNS rebinding). Each redirect is checked the same way. It follows at most 3 and stops after 5 seconds, redirects included. It reads at most `maxBytes` of a body, and a link check reads none.

`createLinkChecker` (`apps/api/src/link-checks.ts`) keeps each answer for 10 minutes and runs at most 16 fetches at once. One check run fetches at most 50 links, 4 at a time, and waits 10 seconds for them in all: a link still unanswered then didn't answer in time, and links past the first 50 aren't fetched. A publish runs its checks holding the Workspace's publish lock and a database connection, so without these limits an email of slow links (a tarpit) held both for many minutes and made every other Workspace's links wait their turn (amended by the final review, #77). So the review's check run and the publish right after it fetch each link once, and so does a link in many emails. A preview runs on every edit, so it never fetches links; only check runs and publishes do. The API checks links unless `LIVERY_LINK_CHECKS=off`, which the editor's e2e suite sets to stay offline. Tests give the app a checker pointed at a local fixture site (`apps/api/test/fixtures/sites.ts`). That site is an https server on 127.0.0.1, its certificate made at start, and only its own ports count as public there.

## Considered options

- **Check the rendered email's links.** They would include Liquid-built links, rendered with the sample's made-up URLs, so most would fail for nothing. The rendered email also no longer says which block a link came from.
- **Make every broken link must-fix.** A site that's down for a minute, or a DNS hiccup at publish, would block a Brand change in every email. Only a page that says it isn't there blocks.
- **Fetch links in the browser.** Cross-origin requests can't read the status. Each person's browser would ask again, and it couldn't hold the publish.
- **A second list beside #66's "Worth a look before you publish" box.** One plain list replaces it, with #66's warnings under worth a look.

## Consequences

- Check runs and publishes wait on other people's servers, at most 10 seconds in all, inside the publish's transaction. The review's run usually fills the cache first.
- A publish can now fail because a page went missing since the email was written. The 422 names the link and its block, as the review does. Taking an email back to an earlier Version (ADR 0053) doesn't fetch its links: it puts back what was live, and a missing page shouldn't stop that.
- Most emails written without preview text now publish with a `preview_text` warning. The Blank Starter has preview text, so no Starter does.
- Check messages keep naming the Template key and Element ID, for API and CLI callers. The editor says the email's name and the block's instead.
