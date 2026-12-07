/**
 * Assistants' access tokens, turned into who is calling (docs/adr/0033). The MCP server
 * (remote-mcp.ts) authenticates every `/mcp` request with `requireAssistant`; the token never
 * reaches `/v1`, whose middleware knows only API keys and sessions. The MCP tools call `/v1`
 * in-process instead, each request handed the resolved principal (delegation.ts, docs/adr/0036).
 */
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { AppEnv, Principal } from "../context.ts";
import type { Database } from "../db/client.ts";
import { protectedResource, type Auth } from "./better-auth.ts";
import { findMember } from "./middleware.ts";

/** A member acting through an assistant they connected: an agent (ADR 0022). */
export type AssistantPrincipal = Extract<Principal, { kind: "member" }> & {
  assistant: NonNullable<Extract<Principal, { kind: "member" }>["assistant"]>;
};

/**
 * The Member, Workspace and assistant behind an `Authorization: Bearer lv_at_…` header, or
 * undefined if the token is missing, unknown, expired, revoked, not for `/mcp`, or its person is
 * no longer a Member of the grant's Workspace. The Role is the Member's current one.
 */
async function resolveAssistant(
  db: Database,
  auth: Auth,
  authorization: string | undefined,
): Promise<AssistantPrincipal | undefined> {
  const token = authorization?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  if (!token) return undefined;
  const verified = await auth.verifyAssistantToken(token);
  if (!verified) return undefined;
  const member = await findMember(db, verified.workspaceId, { userId: verified.userId });
  if (!member) return undefined;
  const assistant = { grantId: verified.grantId, name: verified.assistantName };
  return {
    kind: "member",
    workspaceId: verified.workspaceId,
    ...member,
    keyId: verified.grantId,
    assistant,
  };
}

/**
 * The 401 an MCP client starts authorizing from (RFC 6750 §3, RFC 9728 §5.1): where the
 * protected resource metadata is and which scope to ask for, plus `invalid_token` when it sent
 * a token that no longer works.
 */
function assistantChallenge(c: Context<AppEnv>, baseUrl: string, sentToken: boolean): Response {
  const { metadataUrl, scope } = protectedResource(baseUrl);
  const parts = [`resource_metadata="${metadataUrl}"`, `scope="${scope}"`];
  if (sentToken) {
    parts.push('error="invalid_token"', 'error_description="The access token is not valid"');
  }
  c.header("www-authenticate", `Bearer ${parts.join(", ")}`);
  return c.json(rpcError(-32001, "Unauthorized"), 401);
}

/** A JSON-RPC error answer outside any request (`id: null`), as MCP's transport sends them. */
export function rpcError(code: number, message: string) {
  return { jsonrpc: "2.0" as const, error: { code, message }, id: null };
}

/** Refuses a request without a working assistant token; sets `principal` and `workspaceId`. */
export function requireAssistant(db: Database, auth: Auth, baseUrl: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const authorization = c.req.header("authorization");
    const principal = await resolveAssistant(db, auth, authorization);
    if (!principal) return assistantChallenge(c, baseUrl, authorization !== undefined);
    c.set("principal", principal);
    c.set("workspaceId", principal.workspaceId);
    return next();
  });
}
