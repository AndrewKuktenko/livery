# The remote MCP tools call /v1 in-process as the assistant

Hosted assistants reach Livery's MCP tools at `/mcp` over Streamable HTTP (spec #26, "Remote MCP"); `livery mcp` serves them over stdio. Both register one tool set, `createLiveryMcpServer` in `packages/mcp` (`@livery/mcp`, private, vendored into the CLI's dist like `@livery/contract`, ADR 0018). The tools stay thin API calls (ADR 0016): each makes one call through a `LiveryApi`, `request(method, path, body)`, which throws `LiveryApiError` for a refusal. The tools turn that into the agent's `isError` result. The CLI implements `LiveryApi` over HTTP with its key.

The remote server (`apps/api/src/remote-mcp.ts`) implements it in-process. `requireAssistant` (ADR 0033) resolves the access token to the Member's principal. Then each tool call builds a `Request` for the `/v1` route, hands it to `actAs(request, principal)` (`auth/delegation.ts`), and passes it to the app's own `fetch`. `authenticate` takes the principal from that registry before it looks at any header. The registry is a `WeakMap` keyed by the `Request` object, which only code in the process holds, so no request from the network can claim a principal. The route, its Role and permission gates, ADR 0022's agent rules (`keyId` is the grant ID) and the audit log then run exactly as they do for a CLI key.

- **Transport.** `createMcpHandler` from `@modelcontextprotocol/server` 2.4.0, stateless: every POST builds a fresh server from the factory, so any machine answers any request. It serves 2026-07-28 clients and, statelessly, older `initialize` ones, as `serveStdio` does for `livery mcp`. GET and DELETE answer 405 (2026-07-28 has no stream or session to end). Spec #26 names POST and GET; GET is the server-sent-event stream older transports open, and a stateless server has nothing to send on it, so 405 stays (decided in the v1.1 review): the transports tell a client to carry on over POST alone when GET gets 405. The principal reaches the factory as the SDK's `authInfo.extra`.
- **Audit.** A write made through an assistant records the Member, the grant (as `key_id`) and the assistant's registered name (`audit_events.assistant_name`), so the log names it after the grant is revoked.
- **Agent rules are visible.** `request_publish` is the only way an agent publishes. When the agent rules hold the publish, the request's create response carries `refusal` (`agent_publish_off`, or `critical_template` with its `templates`), so the agent knows why it is waiting.
- **Limits.** 120 JSON-RPC messages a minute per grant (`DEFAULT_ASSISTANT_RATE_LIMIT`, `AppDeps.assistantRateLimit`), counted in memory per machine: a legacy (2025-03-26) batch counts each message, so one POST can't carry a hundred tool calls. Over it, 429 with `Retry-After`.
- **Browsers.** CORS allows any origin without credentials, since a bearer token authorizes each call, never a cookie. An `Origin` that isn't https, http on a loopback address or Livery's own gets 403, which is the transport's DNS-rebinding check.
- **Sentry** already drops MCP inputs and outputs and request bodies (`sentry.ts`).

## Considered options

- **Forward the assistant's token to `/v1`**: the simplest wiring, but the token is for the `/mcp` resource, and MCP forbids passing it on (ADR 0033).
- **Mint a short-lived internal credential per call** (an HMAC header naming the grant): this works across processes, but it's a secret to rotate and a header to forge if it leaks, and the tools never leave the process.
- **Call the domain functions directly** (the tools import `requestPublish` and the rest): this skips HTTP parsing, but it would duplicate each route's validation, permission gates and audit recording, the rules ADR 0016 keeps in one place. The CLI and the remote tools would also no longer share one tool module.
- **A `publish` tool**, so an agent could get `agent_publish_off` back from `POST /v1/publish`: no tool publishes (ADR 0016, 0022), and the CLI's tool list is pinned by its tests. The `refusal` field reports the same codes through `request_publish`.
- **`legacy: "reject"`** (only 2026-07-28 clients): assistants that still speak 2025 revisions couldn't connect, and serving them statelessly costs nothing.

## Consequences

- A new tool is added once, in `packages/mcp`, and both servers get it. `apps/api/test/remote-mcp.test.ts` checks that the remote list equals the CLI's.
- An in-process call goes through the whole middleware stack once more. That's about a millisecond per tool call.
- The rate limit isn't shared between machines. With 2 API machines, a grant can make up to twice the limit.
- Publish requests (`publish_requests.assistant_name`) and Versions (`author_name`, unused for a Member's publish otherwise) store the assistant's name too, so the queue and the history say which assistant asked or published (`assistantName` in `requestedBy` and a Member `author`), after its grant is gone as well.
