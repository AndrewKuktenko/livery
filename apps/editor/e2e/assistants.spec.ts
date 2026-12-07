import { createHash, randomBytes } from "node:crypto";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test, type Page } from "@playwright/test";
import { apiUrl, editorUrl, seedPerson, signIn } from "./seed.ts";
import { goTo } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Where the assistant's browser callback lands; nothing listens there, the test answers it. */
const CALLBACK = "http://127.0.0.1:33418/callback";
const MCP = `${apiUrl}/mcp`;

/** An MCP assistant registering itself (RFC 7591), as Claude does before asking to connect. */
async function registerAssistant(name: string): Promise<string> {
  const response = await fetch(`${apiUrl}/v1/auth/oauth2/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { client_id: string }).client_id;
}

/**
 * Opens the authorization endpoint in the page, as the assistant would in the person's browser,
 * and answers its callback. Returns the PKCE verifier and a promise of the callback's URL.
 */
async function startConnecting(page: Page, assistantId: string) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const callback = new Promise<URL>((resolve) => {
    void page.route(`${CALLBACK}**`, async (route) => {
      resolve(new URL(route.request().url()));
      await route.fulfill({ contentType: "text/html", body: "<h1>Back in the assistant</h1>" });
    });
  });
  const query = new URLSearchParams({
    response_type: "code",
    client_id: assistantId,
    redirect_uri: CALLBACK,
    scope: "agent offline_access",
    state: "e2e-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP,
  });
  await page.goto(`${apiUrl}/v1/auth/oauth2/authorize?${query.toString()}`);
  return { verifier, callback };
}

async function tokenFor(assistantId: string, code: string, verifier: string): Promise<string> {
  const response = await fetch(`${apiUrl}/v1/auth/oauth2/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: CALLBACK,
      client_id: assistantId,
      code_verifier: verifier,
      resource: MCP,
    }),
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** The Templates an MCP client (2026-07-28) lists through Livery's `/mcp` with `token`. */
async function templatesOverMcp(token: string): Promise<unknown> {
  const session = new Client(
    { name: "e2e-assistant", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await session.connect(
    new StreamableHTTPClientTransport(new URL(MCP), { authProvider: { token: async () => token } }),
  );
  const result = await session.callTool({ name: "list_templates", arguments: {} });
  await session.close();
  const [block] = result.content as { type: string; text?: string }[];
  // The tool's JSON is inside its <livery-data> tags (packages/mcp).
  const inside = /<livery-data>\n([\s\S]*)\n<\/livery-data>$/.exec(block?.text ?? "")?.[1];
  return inside === undefined ? undefined : (JSON.parse(inside) as unknown);
}

/** Drafts a Slot and asks for a publish over Livery's `/mcp` with `token`, as an assistant would. */
async function requestPublishOverMcp(token: string): Promise<void> {
  const session = new Client(
    { name: "e2e-assistant", version: "1.0.0" },
    { versionNegotiation: { mode: { pin: "2026-07-28" } } },
  );
  await session.connect(
    new StreamableHTTPClientTransport(new URL(MCP), { authProvider: { token: async () => token } }),
  );
  const drafted = await session.callTool({
    name: "set_slot",
    arguments: {
      template: "booking.confirmed",
      slot: "body",
      locale: "en-US",
      value: "<p>Hello again, {{ firstName }}</p>",
    },
  });
  const requested = await session.callTool({ name: "request_publish", arguments: {} });
  await session.close();
  expect(drafted.isError).toBeFalsy();
  expect(requested.isError).toBeFalsy();
}

/** Whether Livery's MCP endpoint still lets `token` in. */
async function reachesMcp(token: string): Promise<boolean> {
  const response = await fetch(MCP, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  return response.status !== 401;
}

test("a signed-out Member signs in, approves an assistant for one Workspace, then disconnects it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking, Beta: booking });
  const assistantId = await registerAssistant("Claude");
  const { verifier, callback } = await startConnecting(page, assistantId);

  // Signed out: sign in, then back to the consent screen with the request intact.
  await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Connect Claude" })).toBeVisible();
  await expect(page.getByText("127.0.0.1:33418")).toBeVisible();
  await page.getByLabel("Workspace", { exact: true }).selectOption({ label: "Beta (Manager)" });
  const may = page.getByRole("region", { name: "What it can do" });
  await expect(may).toContainText("In Beta, it can:");
  await expect(may).toContainText("Never publish an email only people publish");
  await page.getByRole("button", { name: "Approve" }).click();

  const back = await callback;
  expect(back.searchParams.get("state")).toBe("e2e-state");
  const token = await tokenFor(assistantId, back.searchParams.get("code")!, verifier);
  expect(await templatesOverMcp(token)).toEqual({
    templates: [expect.objectContaining({ key: "booking.confirmed" })],
    accountFields: [],
  });
  // Its request in the queue names the assistant, not "an API key".
  await requestPublishOverMcp(token);
  await page.goto(`/w/${owner.workspaces.Beta!}/publish-requests`);
  await expect(
    page.getByRole("list", { name: "Waiting for approval" }).getByRole("article"),
  ).toContainText("Op, using the assistant “Claude”");

  await page.goto(`/w/${owner.workspaces.Acme!}`);
  await goTo(page, "Connected assistants");
  await expect(page.getByRole("heading", { name: "Connected assistants", level: 1 })).toBeVisible();
  const row = page.getByRole("list", { name: "Connected assistants" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Claude");
  await expect(row).toContainText("Beta");
  await expect(row).toContainText("Last used just now");

  await row.getByRole("button", { name: "Disconnect Claude" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Disconnect" }).click();
  await expect(
    page.getByText("You haven't connected an assistant yet. Assistants you connect show here."),
  ).toBeVisible();
  expect(await reachesMcp(token)).toBe(false);
});

test("denying an assistant sends the browser back to it with access_denied", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  const assistantId = await registerAssistant("Sketchy helper");
  const { callback } = await startConnecting(page, assistantId);

  await expect(page.getByRole("heading", { name: "Connect Sketchy helper" })).toBeVisible();
  await page.getByRole("button", { name: "Deny" }).click();
  const back = await callback;
  expect(back.searchParams.get("error")).toBe("access_denied");
  expect(back.searchParams.get("code")).toBeNull();
});

test("the Connected assistants page gives the MCP server's own URL, which answers through the editor's origin too", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await goTo(page, "Connected assistants");
  // The URL the API issues tokens for: an assistant checks the two match.
  await expect(page.getByText(MCP, { exact: true })).toBeVisible();

  // In development the editor has its own origin; the MCP server and its discovery documents
  // still answer there, never the editor's page.
  const metadata = await fetch(`${editorUrl}/.well-known/oauth-protected-resource/mcp`);
  expect(metadata.headers.get("content-type")).toContain("application/json");
  expect(((await metadata.json()) as { resource: string }).resource).toBe(MCP);
  const mcp = await fetch(`${editorUrl}/mcp`, { method: "POST" });
  expect(mcp.status).toBe(401);
});
