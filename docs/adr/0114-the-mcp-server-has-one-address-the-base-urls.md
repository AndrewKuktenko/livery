# The MCP server has one address, the base URL's

Production answers on two hosts: `app.liverymail.com` (`LIVERY_BASE_URL`, the editor) and `api.liverymail.com` (the SDK's default). Both served `/mcp`, but every challenge and the protected resource metadata (RFC 9728) named `https://app.liverymail.com/mcp`, because Better Auth's `mcp` plugin takes one canonical resource, binds every token to it (RFC 8707) and refuses a token request for any other (`invalid_target`). An assistant given `https://api.liverymail.com/mcp` was told the resource is on another host: a strict client refuses that, with an error that doesn't say what's wrong, and a token for the `api` URL couldn't be issued at all. Checked on 2026-11-15, connecting a real MCP client to production.

**The MCP server has one address: the base URL's `/mcp`.** On any other host the app answers on, `/mcp` and `/.well-known/oauth-protected-resource/mcp` answer 404 with a message that names that address (`mcpOnlyAt`, `apps/api/src/remote-mcp.ts`), instead of a challenge for another resource. The base URL's host is unchanged. Development and the e2e suite reach `/mcp` through proxies that rewrite the Host to the API's (`changeOrigin`), so they are on the base URL's host.

Considered and not taken:

- **One resource per host.** Each host advertising itself would need tokens bound to several resources, and the plugin issues and checks exactly one.
- **Redirecting `api`'s `/mcp` to `app`'s.** A cross-origin redirect drops the `Authorization` header (Fetch), and a client that followed it would still compare the resource with the URL it was given.

The address people give an assistant is the one the editor shows under **Connected assistants**, the base URL's `/mcp`: `https://app.liverymail.com/mcp` in production.
