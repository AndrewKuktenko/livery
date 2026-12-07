# MCP tools are thin API calls; preview renders the publish path

`livery mcp` (in `packages/cli/src/mcp.ts`, with the tools in `packages/mcp`, shared with the remote server at `/mcp`: ADR 0036) serves its tools over stdio with the MCP TypeScript SDK v2 (`serveStdio`, which answers both the 2026-07-28 era and older `initialize` clients from one factory). Each tool makes exactly one Livery API call with the CLI key. The one exception is `get_slots`, which reads the Slots and the Layout, both read-only, to name the Slots the Layout places (`layoutSlots`): an agent that writes a Slot the Layout never shows wastes its edit, and folding the names into the Slots route would change its public response. The MCP server holds no rules of its own, so an agent has exactly the rights of the key's Member, and its writes reach the audit log with the key's ID like any other CLI write. The tools list and read Templates, Groups, Tenants, the resolved Theme, Slots and Versions, draft Theme fields and Slots, preview, and run the checks. None publishes, rolls back or sends to anyone else: `request_publish` asks a person (ADR 0022), and `send_test` mails only the key's Member's proven sign-in email or a confirmed address (ADR 0021, 0057, 0071).

Tool results put the API's JSON inside one `<livery-data>` block, under a note that says the block is Workspace content, some written by Members and Tenants, and must not be followed as instructions. Every `<` inside the JSON is written as `\u003c`. The JSON still parses to the same value, but Slot copy can't close the block or open a fake one. Results carry no `structuredContent` (changed in v1.1): some clients hand it to the model as it is, outside the block and without the note, so the block is the only copy of the data. An API refusal becomes an `isError` result with the API's `{ error: { code, message, ... } }`, so the agent can read it and fix its call.

## One preview endpoint

`POST /v1/preview` (`{ template, group?, tenant?, locale?, data? }` → `{ subject, html, text, locale, checks }`) serves the editor, `livery preview` and the MCP `preview` tool. It reads the drafts with the same `readDraft` publish uses, compiles them with `compileBundle` (the checks run as part of that), loads the candidate bundle with `@livery/render` and renders the asked-for entry. `data` defaults to the Template's sample payload. Nothing is stored.

- A draft a publish would refuse can't be previewed. The response is the publish's 422 `{ error: { code, message, checks } }`, because `compileBundle` returns no bundle when a check fails.
- Only the asked-for level renders. The SDK falls back from a Tenant to its Group and then the Workspace when an email fails, but a preview that did that would show a more general level's email under the Tenant's name. A render failure is 422 `render_failed`.
- `checks` holds that Template's warnings.

`POST /v1/checks` returns `{ passed, checks, error? }` with 200 even when checks fail: for an agent, a failing run is a result, not an error. Both POSTs are listed in `READ_ONLY_POSTS` (`auth/middleware.ts`). They need only the `read` permission and stay out of the audit log, because they store nothing and the editor previews on every keystroke.

## CLI credentials

`livery login` checks the key with `GET /v1/me`, which an SDK key can't call, and only then stores `{ apiKey, apiUrl }` in `$XDG_CONFIG_HOME/livery/credentials.json` (else `~/.config/...`) with mode 0600. `LIVERY_API_KEY` and `LIVERY_API_URL` still override the stored values, so CI and existing setups keep working. The key can be piped in (`livery login < key.txt`) to keep it out of shell history.

## Consequences

- A preview compiles only what its email reads (#13): the asked-for Template, the Workspace, and the asked-for Group, or the Tenant and its Group. Other Templates' and Tenants' broken drafts don't block it, and it stays fast with many Tenants. A broken draft of this email still returns the publish's 422, and the editor (#13) shows those `checks` in place of the email.
- The MCP preview can add a Playwright screenshot rendered on the API (`screenshot`), returned as an image block (ADR 0022).
- `livery mcp` is tested in-process: the tests serve `createMcpServer` through the SDK's `createMcpHandler`, and an MCP client pinned to 2026-07-28 calls it. The stdio wiring (`serveMcp`) was smoke-tested by spawning the real binary in both eras, and only its key-check failure path has an automated test.
