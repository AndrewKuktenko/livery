/**
 * How the remote MCP server's tools call `/v1` as an assistant (docs/adr/0036): in-process
 * requests, each handed the principal `requireAssistant` resolved. Keyed by the `Request` object
 * itself, which only code in this process holds, so nothing that arrives over the network can
 * claim a principal, and the access token never reaches `/v1`.
 */
import type { AssistantPrincipal } from "./assistants.ts";

const delegated = new WeakMap<Request, AssistantPrincipal>();

/** Marks `request` as made by `principal`'s assistant; pass it straight to `app.fetch`. */
export function actAs(request: Request, principal: AssistantPrincipal): Request {
  delegated.set(request, principal);
  return request;
}

/** The assistant an in-process request acts as (see `actAs`), if any. */
export function delegatedPrincipal(request: Request): AssistantPrincipal | undefined {
  return delegated.get(request);
}
