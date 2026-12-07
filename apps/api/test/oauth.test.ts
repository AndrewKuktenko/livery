import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, EDITOR_URL, type TestApi } from "./harness.ts";
import {
  approve,
  authorize,
  callMcp,
  connectAssistant,
  decide,
  pkce,
  postToAuthServer,
  exchangeCode,
  ISSUER,
  MCP_RESOURCE,
  refresh,
  registerAssistant,
  type Tokens,
} from "./oauth-flow.ts";

/** The signed-in person's connected assistants. */
async function grantsOf(person: { get(path: string): Promise<Response> }) {
  const listed = await person.get("/v1/connected-assistants");
  return ((await listed.json()) as { assistants: { grantId: string; lastUsedAt: string | null }[] })
    .assistants;
}

/** Where the authorization endpoint sent the browser. */
const locationOf = (response: Response) => new URL(response.headers.get("location") ?? "");

describe("OAuth discovery for MCP assistants", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("the authorization server metadata (RFC 8414) is served at the path-inserted well-known URL", async () => {
    const response = await api.fetch(`${BASE_URL}/.well-known/oauth-authorization-server/v1/auth`);
    expect(response.status).toBe(200);
    const metadata = (await response.json()) as Record<string, unknown>;
    expect(metadata).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth2/authorize`,
      token_endpoint: `${ISSUER}/oauth2/token`,
      registration_endpoint: `${ISSUER}/oauth2/register`,
      revocation_endpoint: `${ISSUER}/oauth2/revoke`,
      code_challenge_methods_supported: ["S256"],
      response_types_supported: ["code"],
      authorization_response_iss_parameter_supported: true,
    });
    expect(metadata.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
    expect(metadata.scopes_supported).toEqual(["agent", "offline_access"]);
  });

  test("the protected resource metadata (RFC 9728) for /mcp names Livery's authorization server", async () => {
    for (const path of [
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource",
    ]) {
      const response = await api.fetch(`${BASE_URL}${path}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        resource: MCP_RESOURCE,
        authorization_servers: [ISSUER],
        bearer_methods_supported: ["header"],
        scopes_supported: ["agent"],
      });
    }
  });
});

describe("connecting an assistant", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("registration, authorization, consent, token, refresh and revoke", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api, { name: "Claude" });

    const request = await authorize(api, acme.owner, assistant);
    expect(request.response.status).toBe(302);
    expect(request.oauthQuery).toBeDefined();

    const consent = await acme.owner.get(
      `/v1/assistant-consent?oauthQuery=${encodeURIComponent(request.oauthQuery!)}`,
    );
    expect(consent.status).toBe(200);
    expect(await consent.json()).toEqual({
      assistantName: "Claude",
      redirectHost: "127.0.0.1:33418",
      workspaces: expect.arrayContaining([
        {
          workspaceId: acme.workspaceId,
          name: "Acme",
          role: "manager",
          accountId: acme.accountId,
          accountRole: "owner",
        },
      ]),
    });

    const code = await approve(acme.owner, request, acme.workspaceId);
    const exchanged = await exchangeCode(api, assistant, code, request.verifier);
    expect(exchanged.status).toBe(200);
    const tokens = (await exchanged.json()) as Tokens;
    expect(tokens).toMatchObject({
      token_type: "Bearer",
      expires_in: 3600,
      scope: "agent offline_access",
    });
    expect(tokens.access_token).toMatch(/^lv_at_/);
    expect(tokens.refresh_token).toMatch(/^lv_rt_/);

    const refreshed = await refresh(api, assistant, tokens.refresh_token);
    expect(refreshed.status).toBe(200);
    const next = (await refreshed.json()) as Tokens;
    expect(next.refresh_token).not.toBe(tokens.refresh_token);
    expect(next.access_token).not.toBe(tokens.access_token);

    const listed = await acme.owner.get("/v1/connected-assistants");
    expect(listed.status).toBe(200);
    const { assistants } = (await listed.json()) as {
      assistants: { grantId: string; name: string; workspaceId: string; workspaceName: string }[];
    };
    expect(assistants).toEqual([
      {
        grantId: expect.any(String),
        name: "Claude",
        workspaceId: acme.workspaceId,
        workspaceName: "Acme",
        connectedAt: expect.any(String),
        lastUsedAt: null,
      },
    ]);

    const revoked = await acme.owner.delete(`/v1/connected-assistants/${assistants[0]!.grantId}`);
    expect(revoked.status).toBe(204);
    expect((await refresh(api, assistant, next.refresh_token)).status).toBe(400);
    expect(await (await acme.owner.get("/v1/connected-assistants")).json()).toEqual({
      assistants: [],
    });
  });
});

describe("an assistant's access token", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("without a token, /mcp answers 401 with the RFC 9728 challenge", async () => {
    const response = await callMcp(api);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp", scope="agent"`,
    );
  });

  test("it reaches /mcp until its grant is revoked, then stops at once", async () => {
    const acme = await api.createWorkspace("Acme");
    const { tokens } = await connectAssistant(api, acme.owner, acme.workspaceId);

    const used = await callMcp(api, tokens.access_token);
    expect(used.status).not.toBe(401);
    const [grant] = await grantsOf(acme.owner);
    expect(grant!.lastUsedAt).toEqual(expect.any(String));

    expect((await acme.owner.delete(`/v1/connected-assistants/${grant!.grantId}`)).status).toBe(
      204,
    );
    const refused = await callMcp(api, tokens.access_token);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  test("it stops working when its Member leaves the Workspace", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    const { tokens } = await connectAssistant(api, editor, acme.workspaceId);
    expect((await callMcp(api, tokens.access_token)).status).not.toBe(401);

    expect((await acme.owner.delete(`/v1/members/${editor.memberId}`)).status).toBe(204);
    expect((await callMcp(api, tokens.access_token)).status).toBe(401);
  });

  test("API keys and other tokens don't reach /mcp, and assistant tokens don't reach /v1", async () => {
    const acme = await api.createWorkspace("Acme");
    expect((await callMcp(api, acme.apiKey)).status).toBe(401);
    expect((await callMcp(api, "lv_at_not-a-token")).status).toBe(401);

    const { tokens } = await connectAssistant(api, acme.owner, acme.workspaceId);
    expect((await acme.withKey(tokens.access_token).get("/v1/templates")).status).toBe(401);
  });
});

describe("the authorization server's rules", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("only S256 PKCE is accepted", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    for (const overrides of [
      { code_challenge_method: "plain" },
      { code_challenge: undefined, code_challenge_method: undefined },
    ]) {
      const { response, oauthQuery } = await authorize(api, acme.owner, assistant, overrides);
      expect(oauthQuery).toBeUndefined();
      const back = locationOf(response);
      expect(`${back.origin}${back.pathname}`).toBe(assistant.redirectUri);
      expect(back.searchParams.get("error")).toBe("invalid_request");
    }

    // A code from an S256 request needs the matching verifier.
    const request = await authorize(api, acme.owner, assistant);
    const code = await approve(acme.owner, request, acme.workspaceId);
    expect((await exchangeCode(api, assistant, code, pkce().verifier)).status).toBe(400);
  });

  test("redirect URIs must match a registered one exactly, and the browser is not sent to another", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api, {
      redirectUris: ["http://127.0.0.1:33418/callback"],
    });
    for (const redirect_uri of [
      "http://127.0.0.1:40000/callback",
      "http://127.0.0.1:33418/callback/",
      "http://127.0.0.1:33418/callback?x=1",
      "https://evil.example/callback",
    ]) {
      const { response, oauthQuery } = await authorize(api, acme.owner, assistant, {
        redirect_uri,
      });
      expect(oauthQuery).toBeUndefined();
      expect(locationOf(response).searchParams.get("error")).toBe("invalid_redirect");
      expect(locationOf(response).origin).not.toBe(new URL(redirect_uri).origin);
    }
  });

  test("only https or loopback redirect URIs can be registered", async () => {
    for (const uri of [
      "http://assistant.example/callback",
      "cursor://anysphere.cursor-retrieval/oauth/callback",
      "https://assistant.example/callback#fragment",
      "javascript:alert(1)",
    ]) {
      const response = await postToAuthServer(api, "register", {
        client_name: "Sketchy",
        redirect_uris: [uri],
        token_endpoint_auth_method: "none",
      });
      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBe("invalid_redirect_uri");
    }
    for (const uri of [
      "https://claude.ai/api/mcp/auth_callback",
      "http://localhost:6274/oauth/callback",
      "http://[::1]:8080/callback",
    ]) {
      await registerAssistant(api, { redirectUris: [uri] });
    }
  });

  test("a signed-out browser is sent to the consent page, which signs in first", async () => {
    const assistant = await registerAssistant(api);
    const { response, oauthQuery } = await authorize(api, undefined, assistant);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toMatch(`${EDITOR_URL}/oauth/consent?`);
    expect(oauthQuery).toContain("sig=");
  });

  test("denying sends the browser back with access_denied", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    const request = await authorize(api, acme.owner, assistant);
    const denied = await decide(acme.owner, request.oauthQuery!, "deny");
    expect(denied.status).toBe(200);
    const back = new URL(((await denied.json()) as { redirectUrl: string }).redirectUrl);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe(request.state);
    expect(back.searchParams.get("code")).toBeNull();
  });

  test("consent binds to a Workspace of the person's own, signed in, for a query the server signed", async () => {
    const acme = await api.createWorkspace("Acme");
    const other = await api.createWorkspace("Other");
    const assistant = await registerAssistant(api);
    const request = await authorize(api, acme.owner, assistant);

    const notTheirs = await decide(acme.owner, request.oauthQuery!, { approve: other.workspaceId });
    expect(notTheirs.status).toBe(403);
    const noWorkspace = await acme.owner.post("/v1/assistant-consent", {
      oauthQuery: request.oauthQuery,
      decision: "approve",
    });
    expect(noWorkspace.status).toBe(400);

    const tampered = request.oauthQuery!.replace(/scope=[^&]+/, "scope=offline_access");
    const refused = await decide(acme.owner, tampered, { approve: acme.workspaceId });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "consent_expired",
    );
    const details = await acme.owner.get(
      `/v1/assistant-consent?oauthQuery=${encodeURIComponent(tampered)}`,
    );
    expect(details.status).toBe(400);

    // An API key can't approve an assistant, nor list or revoke them.
    const withKey = acme.withKey(acme.apiKey);
    const byKey = await withKey.post("/v1/assistant-consent", {
      oauthQuery: request.oauthQuery,
      decision: "approve",
      workspaceId: acme.workspaceId,
    });
    expect(byKey.status).toBe(403);
    expect((await withKey.get("/v1/connected-assistants")).status).toBe(403);
  });

  test("a grant reaches only its own Workspace, and only its own person revokes it", async () => {
    const acme = await api.createWorkspace("Acme");
    const editor = await acme.addMember("editor");
    await connectAssistant(api, acme.owner, acme.workspaceId);
    const listed = await acme.owner.get("/v1/connected-assistants");
    const [grant] = ((await listed.json()) as { assistants: { grantId: string }[] }).assistants;

    expect(await (await editor.get("/v1/connected-assistants")).json()).toEqual({ assistants: [] });
    expect((await editor.delete(`/v1/connected-assistants/${grant!.grantId}`)).status).toBe(404);
    expect((await acme.owner.delete("/v1/connected-assistants/not-a-grant")).status).toBe(404);
  });

  test("reusing a code is refused and revokes the tokens it issued", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    const request = await authorize(api, acme.owner, assistant);
    const code = await approve(acme.owner, request, acme.workspaceId);
    const first = (await (
      await exchangeCode(api, assistant, code, request.verifier)
    ).json()) as Tokens;

    expect((await exchangeCode(api, assistant, code, request.verifier)).status).toBe(400);
    expect((await callMcp(api, first.access_token)).status).toBe(401);
    expect((await refresh(api, assistant, first.refresh_token)).status).toBe(400);
  });

  test("a token issued for no resource, or for the wrong one, doesn't reach /mcp", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    const elsewhere = await authorize(api, acme.owner, assistant, {
      resource: "https://elsewhere.example/mcp",
    });
    expect(elsewhere.oauthQuery).toBeUndefined();
    expect(locationOf(elsewhere.response).searchParams.get("error")).toBe("invalid_target");

    const request = await authorize(api, acme.owner, assistant, { resource: undefined });
    const code = await approve(acme.owner, request, acme.workspaceId);
    const exchanged = await exchangeCode(api, assistant, code, request.verifier, {
      resource: undefined,
    });
    expect(exchanged.status).toBe(200);
    const tokens = (await exchanged.json()) as Tokens;
    expect((await callMcp(api, tokens.access_token)).status).toBe(401);
  });

  test("a token granted without the agent scope doesn't reach /mcp", async () => {
    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    const request = await authorize(api, acme.owner, assistant, { scope: "offline_access" });
    const code = await approve(acme.owner, request, acme.workspaceId);
    const exchanged = await exchangeCode(api, assistant, code, request.verifier);
    expect(exchanged.status).toBe(200);
    const tokens = (await exchanged.json()) as Tokens;
    expect(tokens.scope).toBe("offline_access");

    const refused = await callMcp(api, tokens.access_token);
    expect(refused.status).toBe(401);
    expect(refused.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  test("a browser-based assistant can call the token endpoint and read discovery from its own origin", async () => {
    const preflight = await api.fetch(`${ISSUER}/oauth2/token`, {
      method: "OPTIONS",
      headers: {
        origin: "https://inspector.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");

    const acme = await api.createWorkspace("Acme");
    const assistant = await registerAssistant(api);
    const request = await authorize(api, acme.owner, assistant);
    const code = await approve(acme.owner, request, acme.workspaceId);
    const exchanged = await postToAuthServer(
      api,
      "token",
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: assistant.redirectUri,
        client_id: assistant.clientId,
        code_verifier: request.verifier,
        resource: MCP_RESOURCE,
      }),
      { origin: "https://inspector.example" },
    );
    expect(exchanged.status).toBe(200);
    expect(exchanged.headers.get("access-control-allow-origin")).toBe("*");
  });
});
