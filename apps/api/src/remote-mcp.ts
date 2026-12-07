/**
 * The remote MCP server at `/mcp` (spec #26, "Remote MCP"; docs/adr/0036): Livery's shared MCP
 * tools (`@livery/mcp`, the same set as `livery mcp`) over Streamable HTTP, for assistants that
 * a Member connected through Livery's OAuth server (docs/adr/0033).
 *
 * - `requireAssistant` turns the access token into the Member's principal, or answers 401 with
 *   the protected resource metadata pointer.
 * - Each tool makes one `/v1` call in-process, handed that principal (`actAs`), so the routes,
 *   their permissions, the agent rules of ADR 0022 and the audit log apply exactly as they do
 *   for a CLI key. The token itself never reaches `/v1`.
 * - Stateless: every POST gets a fresh server from the factory, so any machine answers any
 *   request. 2026-07-28 clients and older (`initialize`) ones are both served; GET and DELETE
 *   answer 405, as the 2026-07-28 transport says.
 */
import { ASSISTANT_SCOPE, type ErrorBody } from "@livery/contract";
import { createLiveryMcpServer, LiveryApiError, type LiveryApi } from "@livery/mcp";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Context } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import { requireAssistant, rpcError, type AssistantPrincipal } from "./auth/assistants.ts";
import { actAs } from "./auth/delegation.ts";
import { isHttpsOrLoopback, MCP_PATH, protectedResource, type Auth } from "./auth/better-auth.ts";
import { API_VERSION, type App, type AppDeps, type AppEnv } from "./context.ts";

/** How many `/mcp` requests one grant may make per window. */
export interface AssistantRateLimit {
  requests: number;
  windowMs: number;
}

/** About two tool calls a second, sustained for a minute: far above what an assistant needs. */
export const DEFAULT_ASSISTANT_RATE_LIMIT: AssistantRateLimit = { requests: 120, windowMs: 60_000 };

/** The MCP server's protected resource metadata (RFC 9728 inserts the resource's path). */
export const MCP_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

/**
 * The MCP server has one address, the base URL's `/mcp` (docs/adr/0114): its tokens are bound
 * to that one resource. On any other host the app answers on (production's api.liverymail.com
 * beside app.liverymail.com), `/mcp` and its metadata answer 404 naming that address, rather
 * than a 401 whose metadata names another host, which a strict client refuses without saying
 * why. Dev proxies rewrite the Host to the API's, so they reach the base URL's host.
 */
export function mcpOnlyAt(baseUrl: string) {
  const own = new URL(baseUrl);
  const { resource } = protectedResource(baseUrl);
  return createMiddleware<AppEnv>(async (c, next) => {
    if (new URL(c.req.url).host === own.host) return next();
    const message = `Livery's MCP server is at ${resource}`;
    return c.req.path === MCP_PATH
      ? c.json(rpcError(-32001, message), 404)
      : c.json({ error: "not_found", message, resource }, 404);
  });
}

/** Serves the MCP endpoint on `app`. */
export function registerRemoteMcp(app: App, deps: AppDeps, auth: Auth): void {
  const { baseUrl } = deps.auth;
  const handler = createMcpHandler(({ authInfo }) => {
    const principal = authInfo?.extra?.principal as AssistantPrincipal;
    return createLiveryMcpServer(inProcess(app, baseUrl, principal), API_VERSION);
  });

  app.use(MCP_PATH, browserAccess(baseUrl));
  app.use(MCP_PATH, requireAssistant(deps.db, auth, baseUrl));
  app.use(MCP_PATH, perGrantLimit(deps.assistantRateLimit ?? DEFAULT_ASSISTANT_RATE_LIMIT));
  app.on(["GET", "POST", "DELETE"], MCP_PATH, (c) => {
    const principal = c.get("principal") as AssistantPrincipal;
    return handler.fetch(c.req.raw, {
      authInfo: {
        token: bearerToken(c),
        clientId: principal.assistant.grantId,
        scopes: [ASSISTANT_SCOPE],
        extra: { principal },
      },
    });
  });
}

/**
 * The tools' API calls: one in-process request to this app per call, as the assistant's
 * principal. A refusal becomes `LiveryApiError`, which the tools return as an error result.
 * There's no `fetchImage`: the server never fetches an address an assistant hands it (it could
 * name one inside Livery's own network), so `upload_image` takes the image's bytes here.
 */
function inProcess(app: App, baseUrl: string, principal: AssistantPrincipal): LiveryApi {
  return {
    async request<T>(method: string, path: string, body?: unknown): Promise<T> {
      // A form (an image upload) goes as multipart, with the boundary Request writes for it.
      const json = body !== undefined && !(body instanceof FormData);
      const request = new Request(new URL(path, baseUrl), {
        method,
        headers: {
          accept: "application/json",
          ...(json ? { "content-type": "application/json" } : {}),
        },
        body: body instanceof FormData ? body : json ? JSON.stringify(body) : undefined,
      });
      const response = await app.fetch(actAs(request, principal));
      const text = await response.text();
      const parsed: unknown = text ? JSON.parse(text) : undefined;
      if (!response.ok) {
        const { code, message, ...details } =
          (parsed as Partial<ErrorBody> | undefined)?.error ?? {};
        throw new LiveryApiError(
          code ?? "http_error",
          message ?? `Livery returned ${response.status} for ${method} ${path}`,
          details,
        );
      }
      return parsed as T;
    },
  };
}

function bearerToken(c: Context<AppEnv>): string {
  return c.req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
}

/**
 * Browser-based MCP clients call from their own origins, so `/mcp` allows any origin, without
 * credentials: a bearer token authorizes each call, never a cookie. The transport still
 * requires validating `Origin` (DNS rebinding): one that isn't https, or http on a loopback
 * address, or Livery's own origin, is refused with 403.
 */
function browserAccess(baseUrl: string) {
  const allowCors = cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: [
      "authorization",
      "content-type",
      "mcp-protocol-version",
      "mcp-method",
      "mcp-name",
      "last-event-id",
    ],
    exposeHeaders: ["www-authenticate", "retry-after"],
    maxAge: 600,
  });
  const own = new URL(baseUrl).origin;
  return createMiddleware<AppEnv>(async (c, next) => {
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== own && !acceptableOrigin(origin)) {
      return c.json(rpcError(-32600, "This Origin may not call Livery's MCP server"), 403);
    }
    return allowCors(c, next);
  });
}

function acceptableOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return url.origin === origin && isHttpsOrLoopback(url);
}

/**
 * At most `limit.requests` JSON-RPC messages per grant in each window of `limit.windowMs`,
 * counted on this machine; over that, 429 with `Retry-After`. A legacy (2025-03-26) batch
 * counts each of its messages, so one HTTP request can't carry a hundred tool calls past the
 * limit. A grant whose window has ended is forgotten when it calls next, and stale windows are
 * swept as the map grows.
 */
function perGrantLimit(limit: AssistantRateLimit) {
  const windows = new Map<string, { start: number; count: number }>();
  return createMiddleware<AppEnv>(async (c, next) => {
    if (c.req.method === "OPTIONS") return next();
    const { grantId } = (c.get("principal") as AssistantPrincipal).assistant;
    const now = Date.now();
    if (windows.size > 10_000) {
      for (const [id, window] of windows) {
        if (now - window.start >= limit.windowMs) windows.delete(id);
      }
    }
    let window = windows.get(grantId);
    if (!window || now - window.start >= limit.windowMs) {
      window = { start: now, count: 0 };
      windows.set(grantId, window);
    }
    const messages = await messageCount(c.req.raw);
    if (window.count + messages > limit.requests) {
      const seconds = Math.ceil((window.start + limit.windowMs - now) / 1000);
      c.header("retry-after", String(Math.max(seconds, 1)));
      return c.json(rpcError(-32000, "Too many requests from this assistant; retry later"), 429);
    }
    window.count += messages;
    return next();
  });
}

/** How many JSON-RPC messages a request carries: a batch's length, otherwise one. */
async function messageCount(request: Request): Promise<number> {
  if (request.method !== "POST") return 1;
  try {
    const body: unknown = await request.clone().json();
    return Array.isArray(body) ? Math.max(body.length, 1) : 1;
  } catch {
    return 1;
  }
}
