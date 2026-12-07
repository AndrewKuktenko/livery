/**
 * Seam 1 helpers for OAuth flows: an MCP assistant registers, a signed-in person authorizes it
 * on the consent screen, and it trades the code for tokens, all over HTTP against the API in
 * memory. OAuth's wire names (`client_id`, `redirect_uris`) are RFC 6749's.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  Client,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { expect } from "vitest";
import { BASE_URL, EDITOR_URL, type Person, type TestApi } from "./harness.ts";

export const ISSUER = `${BASE_URL}/v1/auth`;
export const MCP_RESOURCE = `${BASE_URL}/mcp`;
export const SCOPE = "agent offline_access";
const DEFAULT_REDIRECT = "http://127.0.0.1:33418/callback";

/** A registered assistant (an OAuth client). */
export interface Assistant {
  clientId: string;
  /** Set for confidential assistants only. */
  clientSecret?: string;
  redirectUri: string;
  name: string;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
  scope: string;
}

/** A PKCE pair (RFC 7636): the verifier, and its S256 challenge. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

function form(fields: Record<string, string | undefined>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) body.set(key, value);
  return body;
}

/** POSTs to one of the authorization server's endpoints, as the assistant (no cookie). */
export function postToAuthServer(
  api: TestApi,
  endpoint: "token" | "revoke" | "register",
  body: URLSearchParams | object,
  headers: Record<string, string> = {},
): Promise<Response> {
  const json = !(body instanceof URLSearchParams);
  return api.fetch(`${ISSUER}/oauth2/${endpoint}`, {
    method: "POST",
    headers: {
      "content-type": json ? "application/json" : "application/x-www-form-urlencoded",
      ...headers,
    },
    body: json ? JSON.stringify(body) : body,
  });
}

/** Dynamic client registration (RFC 7591), as an MCP client does it. */
export async function registerAssistant(
  api: TestApi,
  options: { name?: string; redirectUris?: string[]; confidential?: boolean } = {},
): Promise<Assistant> {
  const name = options.name ?? "Claude";
  const redirectUris = options.redirectUris ?? [DEFAULT_REDIRECT];
  const response = await postToAuthServer(api, "register", {
    client_name: name,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: options.confidential ? "client_secret_post" : "none",
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as { client_id: string; client_secret?: string };
  return {
    clientId: body.client_id,
    ...(body.client_secret ? { clientSecret: body.client_secret } : {}),
    redirectUri: redirectUris[0]!,
    name,
  };
}

export interface AuthorizationRequest {
  verifier: string;
  state: string;
  /** The authorization endpoint's answer: a redirect to the consent page, or an error. */
  response: Response;
  /** The consent page's signed query, when the endpoint redirected there. */
  oauthQuery: string | undefined;
}

/** Opens the authorization endpoint in `person`'s browser (or a signed-out one). */
export async function authorize(
  api: TestApi,
  person: Person | undefined,
  assistant: Assistant,
  overrides: Record<string, string | undefined> = {},
): Promise<AuthorizationRequest> {
  const { verifier, challenge } = pkce();
  const state = randomBytes(8).toString("hex");
  const query = form({
    response_type: "code",
    client_id: assistant.clientId,
    redirect_uri: assistant.redirectUri,
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP_RESOURCE,
    ...overrides,
  });
  const url = `${ISSUER}/oauth2/authorize?${query.toString()}`;
  const response = person ? await person.get(url) : await api.fetch(url);
  const location = response.headers.get("location");
  const consentPage = `${EDITOR_URL}/oauth/consent?`;
  const oauthQuery = location?.startsWith(consentPage)
    ? location.slice(consentPage.length)
    : undefined;
  return { verifier, state, response, oauthQuery };
}

/** The consent screen's decision, as the editor posts it. Returns the API's response. */
export function decide(
  person: Person,
  oauthQuery: string,
  decision: { approve: string } | "deny",
): Promise<Response> {
  return person.post(
    "/v1/assistant-consent",
    decision === "deny"
      ? { oauthQuery, decision: "deny" }
      : { oauthQuery, decision: "approve", workspaceId: decision.approve },
  );
}

/** Approves on the consent screen and returns the code from the redirect back. */
export async function approve(
  person: Person,
  request: AuthorizationRequest,
  workspaceId: string,
): Promise<string> {
  expect(request.oauthQuery).toBeDefined();
  const response = await decide(person, request.oauthQuery!, { approve: workspaceId });
  expect(response.status).toBe(200);
  const { redirectUrl } = (await response.json()) as { redirectUrl: string };
  const back = new URL(redirectUrl);
  expect(back.searchParams.get("state")).toBe(request.state);
  expect(back.searchParams.get("iss")).toBe(ISSUER);
  return back.searchParams.get("code")!;
}

/** Trades an authorization code for tokens (the response, so tests can check refusals). */
export function exchangeCode(
  api: TestApi,
  assistant: Assistant,
  code: string,
  verifier: string,
  overrides: Record<string, string | undefined> = {},
): Promise<Response> {
  return postToAuthServer(
    api,
    "token",
    form({
      grant_type: "authorization_code",
      code,
      redirect_uri: assistant.redirectUri,
      client_id: assistant.clientId,
      client_secret: assistant.clientSecret,
      code_verifier: verifier,
      resource: MCP_RESOURCE,
      ...overrides,
    }),
  );
}

export function refresh(api: TestApi, assistant: Assistant, refreshToken: string) {
  return postToAuthServer(
    api,
    "token",
    form({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: assistant.clientId,
      client_secret: assistant.clientSecret,
      resource: MCP_RESOURCE,
    }),
  );
}

/**
 * The whole flow in one call: registers an assistant, `person` approves it for `workspaceId`,
 * and the assistant gets its tokens. `#35`'s MCP tests start here.
 */
export async function connectAssistant(
  api: TestApi,
  person: Person,
  workspaceId: string,
  options: { name?: string } = {},
): Promise<{ assistant: Assistant; tokens: Tokens }> {
  const assistant = await registerAssistant(api, options);
  const request = await authorize(api, person, assistant);
  const code = await approve(person, request, workspaceId);
  const response = await exchangeCode(api, assistant, code, request.verifier);
  expect(response.status).toBe(200);
  return { assistant, tokens: (await response.json()) as Tokens };
}

/** A request to Livery's MCP endpoint with an assistant's access token. */
export function callMcp(api: TestApi, accessToken?: string): Promise<Response> {
  return api.fetch(MCP_RESOURCE, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
}

/**
 * An MCP assistant as a hosted one works: a real `@modelcontextprotocol/client` that finds
 * Livery's authorization server from `/mcp`'s 401, registers itself (RFC 7591), and sends the
 * person's browser to authorize with PKCE. It keeps what it learns in memory.
 */
export class McpAssistant implements OAuthClientProvider {
  readonly redirectUrl = DEFAULT_REDIRECT;
  readonly name: string;
  /** Where the assistant sent the person's browser, last. */
  authorizationUrl: URL | undefined;
  /** Every answer `/mcp` gave it, oldest first. */
  readonly mcpAnswers: { status: number; challenge: string | null }[] = [];
  private registered: StoredOAuthClientInformation | undefined;
  private saved: StoredOAuthTokens | undefined;
  private verifier = "";
  private discovery: OAuthDiscoveryState | undefined;
  private readonly expectedState = randomBytes(8).toString("hex");

  constructor(name = "Claude") {
    this.name = name;
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: this.name,
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }
  state(): string {
    return this.expectedState;
  }
  clientInformation() {
    return this.registered;
  }
  saveClientInformation(information: StoredOAuthClientInformation): void {
    this.registered = information;
  }
  tokens() {
    return this.saved;
  }
  saveTokens(tokens: StoredOAuthTokens): void {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL): void {
    this.authorizationUrl = url;
  }
  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }
  codeVerifier(): string {
    return this.verifier;
  }
  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.discovery = state;
  }
  discoveryState() {
    return this.discovery;
  }
  /** The access token it holds now. */
  get accessToken(): string {
    if (!this.saved) throw new Error(`${this.name} holds no tokens yet`);
    return this.saved.access_token;
  }
}

/** An MCP session of `assistant` on Livery's `/mcp`, speaking 2026-07-28. */
export interface McpSession {
  session: Client;
  call(name: string, args?: Record<string, unknown>): Promise<McpToolResult>;
  close(): Promise<void>;
}

export interface McpToolResult {
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  /** The JSON inside the result's `<livery-data>` tags: what the agent reads. */
  data?: Record<string, unknown>;
}

/** Adds `data`: the JSON a Livery tool result carries inside its `<livery-data>` tags. */
export function withData<T extends McpToolResult>(result: T): T {
  const text = result.content.find((block) => block.type === "text")?.text ?? "";
  const inside = /<livery-data>\n([\s\S]*)\n<\/livery-data>$/.exec(text)?.[1];
  return inside === undefined
    ? result
    : { ...result, data: JSON.parse(inside) as Record<string, unknown> };
}

function mcpTransport(api: TestApi, assistant: McpAssistant) {
  return new StreamableHTTPClientTransport(new URL(MCP_RESOURCE), {
    authProvider: assistant,
    fetch: async (url, init) => {
      const response = await api.fetch(url, init);
      if (String(url) === MCP_RESOURCE) {
        const challenge = response.headers.get("www-authenticate");
        assistant.mcpAnswers.push({ status: response.status, challenge });
      }
      return response;
    },
  });
}

function mcpClient(): Client {
  return new Client(
    { name: "livery-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
}

/** Opens a session with the tokens `assistant` already holds. */
export async function openMcpSession(api: TestApi, assistant: McpAssistant): Promise<McpSession> {
  const session = mcpClient();
  await session.connect(mcpTransport(api, assistant));
  return {
    session,
    async call(name, args = {}) {
      return withData((await session.callTool({ name, arguments: args })) as McpToolResult);
    },
    close: () => session.close(),
  };
}

/**
 * The whole flow as a hosted assistant and a person go through it: the assistant connects and
 * is refused, discovers and registers, sends `person` to authorize with PKCE; they approve
 * `workspaceId` on the consent screen; the assistant trades the code and connects again.
 */
export async function connectMcpAssistant(
  api: TestApi,
  person: Person,
  workspaceId: string,
  assistant = new McpAssistant(),
): Promise<McpSession & { assistant: McpAssistant }> {
  const first = mcpTransport(api, assistant);
  await expect(mcpClient().connect(first)).rejects.toBeInstanceOf(UnauthorizedError);

  const url = assistant.authorizationUrl;
  expect(url?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url?.searchParams.get("resource")).toBe(MCP_RESOURCE);
  const opened = await person.get(url!.toString());
  const consentPage = `${EDITOR_URL}/oauth/consent?`;
  const location = opened.headers.get("location") ?? "";
  expect(location.startsWith(consentPage)).toBe(true);
  const decided = await decide(person, location.slice(consentPage.length), {
    approve: workspaceId,
  });
  expect(decided.status).toBe(200);
  const { redirectUrl } = (await decided.json()) as { redirectUrl: string };
  const callback = new URL(redirectUrl).searchParams;
  expect(callback.get("state")).toBe(assistant.state());
  await first.finishAuth(callback);

  return { ...(await openMcpSession(api, assistant)), assistant };
}
