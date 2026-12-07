# The embed page is framed only by its Workspace's allowed origins, and the exchange checks the framing page too

(Superseded by ADR 0106: the embedded editor is removed, with its page, allowed embed origins and `@livery/embed`. No page Livery serves can be framed.)

The embedded Tenant editor (spec #26) is a page of the editor, `embed.html`, served by the API at `/embed` and `/embed/*` (ADR 0029), that `@livery/embed`'s `mountEditor` puts in a sandboxed iframe. Spec #26 asks for `frame-ancestors` set to the Workspace's allowed embed origins, but the page is served before the iframe has a token, and the token, which names the Workspace, must never be in a URL. Issue #32 offered two ways round that: a signed `workspace` query parameter, or a check of the framing page against the allowed list during the token exchange. We do both halves, without the signature:

- **The page's URL names its Workspace in the clear.** `mountEditor` reads the token's `iss` (without verifying it) and opens `/embed?workspace=<iss>&host=<the page's origin>`. The API answers `/embed` with `Content-Security-Policy: frame-ancestors` and that Workspace's allowed embed origins (`apps/api/src/editor.ts`), stored as `URL.origin` writes them, so `http://localhost:*` on the dev API passes through as a CSP source. No Workspace, an unknown one, one with no allowed origins, or a malformed ID gets `frame-ancestors 'none'`. The browser refuses to render the page anywhere else, before any of its script runs.
- **The exchange checks the page that framed it.** The iframe accepts the `init` message carrying the token only from its parent window and only from the origin `?host=` named, and passes that origin, which the browser vouched for as the message's `origin`, as `hostOrigin` in `POST /v1/embed/sessions`. The API refuses the exchange with 403 `origin_not_allowed` unless `hostOrigin` is one of the token's Workspace's allowed embed origins (Livery's own origins don't count), before the token is verified, so the token isn't used up.

The Workspace ID isn't a secret, so signing it would protect nothing: a page that names a Workspace allowing its own origin can frame an empty editor, which has no session and can't get one without a token that Workspace's Embed key signed, and that token is then checked against its own `iss`'s allowed origins. A lying `?host=` gains nothing either: the parent's real origin then never matches, so the iframe ignores its messages.

The dashboard's pages now answer `frame-ancestors 'none'`: nothing has a reason to frame them.

Every message between the page and the iframe is addressed to the other's origin only (`postMessage(…, origin)`, never `"*"`) and accepted only from the other's window and origin (`packages/embed/src/protocol.ts`). The session lives in the iframe's memory (ADR 0034), and its routes too: navigation inside the editor never touches the host page's history.

(Superseded in part by ADR 0068: the allowed embed origins are the Account's, not a Workspace's, and `/embed?account=` names the Account whose origins go in `frame-ancestors`. Framing only by the allowed origins, and the exchange checking the framing page, still hold.)

## Considered options

- **A signed `workspace` parameter** (an HMAC by the API, or the platform's Embed key signing the URL): it proves the URL came from Livery or the platform, but the Workspace ID it carries isn't a secret and the token exchange checks the Workspace again anyway; the platform would need a second signed value per mount.
- **`document.referrer` in the exchange instead of the postMessage origin**: a page can send no referrer (`Referrer-Policy: no-referrer`), and the referrer is the page that loaded the iframe, not necessarily the one that sends the token. The message's `origin` is the sender's, as the browser saw it.
- **`frame-ancestors` from every allowed origin of every Workspace**: one header for all, but any Workspace's origin could frame any Workspace's editor page, and the header would grow with the customer list.
- **No `frame-ancestors`, the exchange check only**: the page would render inside any site, and a disallowed host would see the editor's empty shell before the exchange refused it.

## Consequences

- `/embed` is the only editor path a foreign page can frame, and only from the origins its Workspace allows. In development, Vite serves the editor without that header; the API serves it in production and in the editor's e2e tests, which build the editor first (`apps/editor/playwright.config.ts`).
- `hostOrigin` is optional in the contract, so a backend exchanging a token itself (no browser, no Origin) still can; the embed always sends it.
- An origin removed from the allowed list stops new mounts at once, and new exchanges; a session already open lasts until its token expires, as before.
- What the exchange answers with (ADR 0034) reaches the host page only through the iframe, which shows it: the token holder's own name, email, level and permissions, and their Workspace's and Group's names. None of it is another Tenant's, so the host learns nothing its own token didn't already say.
