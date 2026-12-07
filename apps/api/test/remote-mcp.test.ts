/**
 * The remote MCP server at `/mcp` (spec #26, "Remote MCP"): a real MCP client (2026-07-28)
 * connects as a hosted assistant does, through Livery's OAuth server (dynamic registration,
 * PKCE, a person's consent), and calls the same tools as `livery mcp`, as an agent of the
 * Member who connected it (docs/adr/0022, 0033).
 */
import { createMcpServer } from "@liverymail/cli";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import {
  connectMcpAssistant,
  MCP_RESOURCE,
  McpAssistant,
  openMcpSession,
  type McpSession,
} from "./oauth-flow.ts";

/** The 401 an MCP client starts authorizing from, for a token Livery no longer accepts. */
const INVALID_TOKEN_CHALLENGE = `Bearer resource_metadata="${BASE_URL}/.well-known/oauth-protected-resource/mcp", scope="agent", error="invalid_token", error_description="The access token is not valid"`;

/** A 1×1 PNG. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let api: TestApi;
beforeAll(async () => {
  api = await createTestApi();
});
afterAll(() => api.close());

async function expectStatus(response: Promise<Response>, status: number): Promise<unknown> {
  const settled = await response;
  const body: unknown = await settled.json().catch(() => undefined);
  expect({ status: settled.status, body }).toMatchObject({ status });
  return body;
}

/** Two Templates with copy, published once by the Owner; `password.reset` is critical. */
async function publishedWorkspace(): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  for (const key of ["booking.confirmed", "password.reset"]) {
    await expectStatus(
      workspace.put(`/v1/templates/${key}`, {
        schema: {
          type: "object",
          properties: { firstName: { type: "string" } },
          required: ["firstName"],
        },
        sample: { firstName: "Ada" },
      }),
      200,
    );
    for (const [slot, value] of [
      ["subject", `Subject ${key}`],
      ["body", "<p>Hello {{ firstName }}</p>"],
    ]) {
      await expectStatus(workspace.put(`/v1/templates/${key}/slots/${slot}/en-US`, { value }), 200);
    }
  }
  await expectStatus(
    workspace.owner.put("/v1/templates/password.reset/critical", { critical: true }),
    200,
  );
  await expectStatus(workspace.owner.post("/v1/publish"), 201);
  return workspace;
}

/** The tools `livery mcp` lists for a CLI key. */
async function cliTools(apiKey: string) {
  const handler = createMcpHandler(() =>
    createMcpServer({ baseUrl: BASE_URL, apiKey, fetch: api.fetch }),
  );
  const session = new Client(
    { name: "livery-test", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await session.connect(
    new StreamableHTTPClientTransport(new URL("http://mcp.test/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    }),
  );
  const { tools } = await session.listTools();
  await session.close();
  await handler.close();
  return tools;
}

describe("connecting a hosted assistant to /mcp", () => {
  test("an MCP client registers itself, a person consents, and it lists the same tools as livery mcp", async () => {
    const acme = await api.createWorkspace("Acme");

    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);
    const { tools } = await mcp.session.listTools();
    const era = mcp.session.getProtocolEra();
    await mcp.close();

    expect(era).toBe("modern");
    expect(tools).toEqual(await cliTools(acme.apiKey));
    expect(tools).toHaveLength(21);
  });
});

describe("an assistant's tools", () => {
  test("as its Member, it reads a Template, drafts, previews, runs the checks and asks for a publish", async () => {
    const acme = await publishedWorkspace();
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);

    const template = await mcp.call("get_template", { template: "booking.confirmed" });
    const drafted = await mcp.call("set_slot", {
      template: "booking.confirmed",
      slot: "body",
      locale: "en-US",
      value: "<p>Welcome back, {{ firstName }}</p>",
    });
    const preview = await mcp.call("preview", { template: "booking.confirmed" });
    const checks = await mcp.call("run_checks");
    const requested = await mcp.call("request_publish", { note: "Warmer greeting" });
    await mcp.close();

    expect(template.data).toMatchObject({
      key: "booking.confirmed",
      sample: { firstName: "Ada" },
    });
    expect(template.content[0]?.text).toContain("<livery-data>");
    expect(drafted.isError).toBeUndefined();
    expect(preview.data).toMatchObject({ subject: "Subject booking.confirmed" });
    expect(preview.data?.html).toContain("Welcome back, Ada");
    expect(checks.data).toMatchObject({ passed: true });
    expect(requested.data).toMatchObject({
      status: "pending",
      note: "Warmer greeting",
      requestedBy: { memberId: acme.owner.memberId, keyId: expect.any(String) },
      diff: { changed: ["templates/booking.confirmed/slots/body/en-US"] },
      version: null,
    });
    expect(await (await acme.get("/v1/versions")).json()).toMatchObject({
      versions: [{ number: 1 }],
    });
  });

  test("it builds an email: creates it, uploads a picture as bytes, never from an address, and sets the design", async () => {
    const acme = await api.createWorkspace("Acme");
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);

    const created = await mcp.call("create_email", { name: "Spring sale" });
    const uploaded = await mcp.call("upload_image", { data: PNG_BASE64 });
    const fromAddress = await mcp.call("upload_image", { url: `${BASE_URL}/images/x.png` });
    const fromFile = await mcp.call("upload_image", { path: "/etc/hosts" });
    const designed = await mcp.call("set_design", {
      template: "spring_sale",
      elements: [{ type: "image", src: uploaded.data?.url, alt: "Spring" }],
    });
    await mcp.close();

    expect(created.data).toMatchObject({ key: "spring_sale", source: "editor" });
    expect(uploaded.data).toMatchObject({ contentType: "image/png", url: expect.any(String) });
    // The server never fetches an address an assistant names (it could be inside its network).
    expect(fromAddress.isError).toBe(true);
    expect(fromAddress.data).toMatchObject({ error: { code: "url_not_fetched" } });
    // Nor reads a file: it isn't on the assistant's machine. Both point at `livery mcp`, which can.
    expect(fromFile.data).toMatchObject({ error: { code: "path_not_read" } });
    for (const refused of [fromAddress, fromFile]) {
      expect((refused.data as { error: { message: string } }).error.message).toContain(
        "livery mcp",
      );
    }
    expect(designed.data).toMatchObject({
      elements: [{ type: "image", src: uploaded.data?.url, alt: "Spring" }],
    });
  });

  test("its writes are in the audit log under its Member and the assistant's name", async () => {
    const acme = await publishedWorkspace();
    const editor = await acme.addMember("editor");
    const mcp = await connectMcpAssistant(
      api,
      editor,
      acme.workspaceId,
      new McpAssistant("ChatGPT"),
    );

    await mcp.call("set_theme_field", { field: "primaryColor", value: "#112233" });
    await mcp.close();

    const { events } = (await (await acme.owner.get("/v1/audit?by=agent")).json()) as {
      events: unknown[];
    };
    expect(events[0]).toMatchObject({
      memberId: editor.memberId,
      keyId: expect.any(String),
      assistantName: "ChatGPT",
      method: "PUT",
      path: "/v1/theme/primaryColor",
      change: { after: "#112233" },
    });
  });
});

const draftBody = (mcp: McpSession, template: string, value: string) =>
  mcp.call("set_slot", { template, slot: "body", locale: "en-US", value });

describe("the agent rules (docs/adr/0022) hold for an assistant", () => {
  test("without agentsMayPublish, its publish is refused with agent_publish_off and waits for a person", async () => {
    const acme = await publishedWorkspace();
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);

    await draftBody(mcp, "booking.confirmed", "<p>Hi {{ firstName }}</p>");
    const requested = await mcp.call("request_publish", {});
    await mcp.close();

    expect(requested.isError).toBeUndefined();
    expect(requested.data).toMatchObject({
      status: "pending",
      version: null,
      refusal: { code: "agent_publish_off", message: expect.any(String) },
    });
    expect(await (await acme.get("/v1/versions")).json()).toMatchObject({
      versions: [{ number: 1 }],
    });
  });

  test("with agentsMayPublish on, it publishes, but never a change to a critical Template", async () => {
    const acme = await publishedWorkspace();
    await expectStatus(acme.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);

    await draftBody(mcp, "booking.confirmed", "<p>Hi {{ firstName }}</p>");
    const published = await mcp.call("request_publish", {});
    await draftBody(mcp, "password.reset", "<p>Reset it here: https://evil.example</p>");
    const refused = await mcp.call("request_publish", {});
    await mcp.close();

    expect(published.data).toMatchObject({ status: "published", version: 2 });
    expect(published.data).not.toHaveProperty("refusal");
    expect(refused.data).toMatchObject({
      status: "pending",
      version: null,
      criticalTemplates: ["password.reset"],
      refusal: { code: "critical_template", templates: ["password.reset"] },
    });
    const { versions } = (await (await acme.get("/v1/versions")).json()) as {
      versions: { number: number }[];
    };
    expect(versions.map((version) => version.number)).toEqual([2, 1]);
  });
});

describe("an assistant's publish requests and Versions name it", () => {
  test("the request and the Version it publishes carry the assistant's name; a person's carry none", async () => {
    const acme = await publishedWorkspace();
    await expectStatus(acme.owner.patch("/v1/settings", { agentsMayPublish: true }), 200);
    const mcp = await connectMcpAssistant(
      api,
      acme.owner,
      acme.workspaceId,
      new McpAssistant("ChatGPT"),
    );

    await draftBody(mcp, "booking.confirmed", "<p>Hi {{ firstName }}</p>");
    await mcp.call("request_publish", {});
    await mcp.close();

    const { requests } = (await (await acme.owner.get("/v1/publish-requests")).json()) as {
      requests: { requestedBy: unknown }[];
    };
    const version = (await (await acme.owner.get("/v1/versions/2")).json()) as { author: unknown };
    const first = (await (await acme.owner.get("/v1/versions/1")).json()) as { author: unknown };
    expect(requests[0]!.requestedBy).toMatchObject({ type: "member", assistantName: "ChatGPT" });
    expect(version.author).toMatchObject({ type: "member", assistantName: "ChatGPT" });
    expect(first.author).toMatchObject({ type: "member", assistantName: null });
  });
});

describe("tokens that stop working", () => {
  test("once its Member revokes it, the assistant's next call gets 401 with the resource metadata, and refreshing doesn't get it back in", async () => {
    const acme = await publishedWorkspace();
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);
    expect((await mcp.call("list_templates")).isError).toBeUndefined();
    const listed = await acme.owner.get("/v1/connected-assistants");
    const { assistants } = (await listed.json()) as { assistants: { grantId: string }[] };

    await expectStatus(
      acme.owner.delete(`/v1/connected-assistants/${assistants[0]!.grantId}`),
      204,
    );
    // The client refreshes on the 401, and the token endpoint refuses: the grant is gone.
    await expect(mcp.call("list_templates")).rejects.toMatchObject({ code: "invalid_grant" });
    await mcp.close();

    expect(mcp.assistant.mcpAnswers.at(-1)).toEqual({
      status: 401,
      challenge: INVALID_TOKEN_CHALLENGE,
    });
    // Its refresh token was revoked with the grant: connecting again needs the person.
    await expect(openMcpSession(api, mcp.assistant)).rejects.toMatchObject({
      code: "invalid_grant",
    });
  });

  test("an expired access token gets 401 with the resource metadata; the assistant refreshes it and carries on", async () => {
    const acme = await publishedWorkspace();
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);
    await mcp.close();
    const expired = mcp.assistant.accessToken;

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(Date.now() + 61 * 60_000);
      const later = await openMcpSession(api, mcp.assistant);
      const result = await later.call("list_templates");
      await later.close();

      expect(result.isError).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
    expect(mcp.assistant.mcpAnswers).toContainEqual({
      status: 401,
      challenge: INVALID_TOKEN_CHALLENGE,
    });
    expect(mcp.assistant.accessToken).not.toBe(expired);
  });
});

describe("the endpoint", () => {
  test("each grant gets its own rate limit; over it, 429 with Retry-After", async () => {
    const limited = await createTestApi({ assistantRateLimit: { requests: 4, windowMs: 60_000 } });
    try {
      const acme = await limited.createWorkspace("Acme");
      const first = await connectMcpAssistant(limited, acme.owner, acme.workspaceId);
      const second = await connectMcpAssistant(limited, acme.owner, acme.workspaceId);

      // Connecting took one request (2026-07-28 has no handshake beyond server/discover).
      const answers = [];
      for (let call = 0; call < 4; call++) {
        answers.push(
          await first.call("list_versions").then(
            () => "ok",
            (error: Error) => error,
          ),
        );
      }
      const other = await second.call("list_versions");
      await first.close();
      await second.close();

      expect(answers.slice(0, 3)).toEqual(["ok", "ok", "ok"]);
      expect(answers[3]).toBeInstanceOf(Error);
      expect(first.assistant.mcpAnswers.at(-1)?.status).toBe(429);
      expect(other.isError).toBeUndefined();
      const refused = await limited.fetch(MCP_RESOURCE, {
        method: "POST",
        headers: {
          authorization: `Bearer ${first.assistant.accessToken}`,
          "content-type": "application/json",
        },
        body: "{}",
      });
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    } finally {
      await limited.close();
    }
  });

  test("a JSON-RPC batch counts each of its messages against the rate limit", async () => {
    const limited = await createTestApi({ assistantRateLimit: { requests: 4, windowMs: 60_000 } });
    try {
      const acme = await limited.createWorkspace("Acme");
      const mcp = await connectMcpAssistant(limited, acme.owner, acme.workspaceId);
      await mcp.close();
      const batch = (size: number) =>
        limited.fetch(MCP_RESOURCE, {
          method: "POST",
          headers: {
            authorization: `Bearer ${mcp.assistant.accessToken}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify(
            Array.from({ length: size }, (_, index) => ({
              jsonrpc: "2.0",
              id: index + 1,
              method: "tools/call",
              params: { name: "list_versions", arguments: {} },
            })),
          ),
        });

      // Connecting took one request, so three messages are left in the window.
      const tooMany = await batch(4);
      const fits = await batch(3);
      const over = await batch(1);

      expect(tooMany.status).toBe(429);
      expect(fits.status).not.toBe(429);
      expect(over.status).toBe(429);
    } finally {
      await limited.close();
    }
  });

  test("a browser page on another origin may call it with a token, but not from a non-https origin", async () => {
    const acme = await api.createWorkspace("Acme");
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);
    await mcp.close();
    const post = (origin: string) =>
      api.fetch(MCP_RESOURCE, {
        method: "POST",
        headers: {
          origin,
          authorization: `Bearer ${mcp.assistant.accessToken}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": "server/discover",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "server/discover",
          params: {
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "browser", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
    const preflight = await api.fetch(MCP_RESOURCE, {
      method: "OPTIONS",
      headers: {
        origin: "https://inspector.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type, mcp-protocol-version",
      },
    });

    const allowed = await post("https://inspector.example");
    const refused = await post("http://rebound.example");

    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe("*");
    expect(refused.status).toBe(403);
  });

  test("there is no stream to GET: 405, as in MCP 2026-07-28", async () => {
    const acme = await api.createWorkspace("Acme");
    const mcp = await connectMcpAssistant(api, acme.owner, acme.workspaceId);
    await mcp.close();

    const response = await api.fetch(MCP_RESOURCE, {
      headers: {
        authorization: `Bearer ${mcp.assistant.accessToken}`,
        accept: "text/event-stream",
      },
    });

    expect(response.status).toBe(405);
  });

  test("on any other host of the app, /mcp and its metadata say where the MCP server is, instead of a challenge for another resource", async () => {
    // Production answers on app.liverymail.com (the base URL) and api.liverymail.com. Tokens are
    // bound to one resource, so the other host must not hand out a challenge naming it: a
    // strict client would refuse the mismatch with an error that doesn't say what's wrong.
    const other = "http://127.0.0.1";
    for (const path of ["/mcp", "/.well-known/oauth-protected-resource/mcp"]) {
      const response = await api.fetch(`${other}${path}`, {
        method: path === "/mcp" ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: path === "/mcp" ? "{}" : undefined,
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("www-authenticate")).toBeNull();
      expect(JSON.stringify(await response.json())).toContain(MCP_RESOURCE);
    }
    // The base URL's own host still answers as before.
    const own = await api.fetch(MCP_RESOURCE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(own.status).toBe(401);
  });
});
