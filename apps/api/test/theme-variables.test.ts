/**
 * Every Slot can read `theme.<field>`, the Workspace's resolved Theme, and a payload's own
 * top-level `theme` wins over Livery's. `tenant.*` is no longer Livery's (docs/adr/0069): Slots
 * read the Workspace details as `workspace.*` instead (workspace-details.test.ts).
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.stay";

async function put(workspace: WorkspaceSession, path: string, body: unknown): Promise<void> {
  const response = await workspace.put(path, body);
  expect({ path, status: response.status }).toEqual({ path, status: 200 });
}

interface Setup {
  body: string;
  subject?: string;
  schema?: Record<string, unknown>;
  sample?: Record<string, unknown>;
}

/** A Workspace whose `booking.stay` has these Slots. */
async function workspaceWith(api: TestApi, setup: Setup): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  await put(workspace, `/v1/templates/${template}`, {
    schema: setup.schema ?? { type: "object", properties: { firstName: { type: "string" } } },
    sample: setup.sample ?? { firstName: "Ada" },
  });
  const slots = `/v1/templates/${template}/slots`;
  await put(workspace, `${slots}/subject/en-US`, { value: setup.subject ?? "Your stay" });
  await put(workspace, `${slots}/body/en-US`, { value: setup.body });
  return workspace;
}

interface Check {
  check: string;
  level: string;
  message: string;
}

async function publish(workspace: WorkspaceSession): Promise<Check[]> {
  const response = await workspace.owner.post("/v1/publish");
  const body = await response.text();
  expect({ status: response.status, body }).toMatchObject({ status: 201 });
  return (JSON.parse(body) as { checks: Check[] }).checks;
}

/** The publish checks' variable findings for the current drafts. */
async function variableChecks(workspace: WorkspaceSession): Promise<Check[]> {
  const response = await workspace.post("/v1/checks", {});
  const { checks } = (await response.json()) as { checks: Check[] };
  return checks.filter((check) => check.check === "variables");
}

async function render(
  api: TestApi,
  workspace: WorkspaceSession,
  input: { data?: Record<string, unknown> } = {},
) {
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys: api.publicKeys,
    cacheDir: false,
  });
  try {
    return await livery.render({ template, data: { firstName: "Ada" }, ...input });
  } finally {
    livery.close();
  }
}

describe("theme variables", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("a Slot reads the Workspace's resolved Theme", async () => {
    const workspace = await workspaceWith(api, {
      subject: "News from {{ theme.senderName }}",
      body: '<p style="color: {{ theme.primaryColor }}">{{ theme.footer }}</p>',
    });
    await put(workspace, "/v1/theme/senderName", { value: "Acme Stays" });
    await put(workspace, "/v1/theme/footer", { value: "Acme <b>Stays</b>" });
    await put(workspace, "/v1/theme/primaryColor", { value: "#112233" });
    await publish(workspace);

    const email = await render(api, workspace);
    expect(email.subject).toBe("News from Acme Stays");
    expect(email.html).toContain('style="color: #112233">Acme &lt;b&gt;Stays&lt;/b&gt;');
  });

  test("a payload's own theme wins over Livery's", async () => {
    const workspace = await workspaceWith(api, {
      schema: { type: "object", properties: { theme: { type: "string" } } },
      sample: { theme: "dark" },
      body: "<p>{{ theme }}</p>",
    });
    await publish(workspace);

    expect((await render(api, workspace, { data: { theme: "dark" } })).html).toContain("dark");
  });

  describe("publish checks", () => {
    test("count every Theme field as declared", async () => {
      const workspace = await workspaceWith(api, {
        body: "<p>{{ theme.footer }} {{ theme.timeZone }}</p>",
      });
      expect(await variableChecks(workspace)).toEqual([]);
      expect((await publish(workspace)).filter((check) => check.check === "variables")).toEqual([]);
    });

    test("name what Livery's theme doesn't have, and tenant, which isn't Livery's", async () => {
      const workspace = await workspaceWith(api, {
        body: "<p>{{ tenant.name | default: '' }} {{ theme.accentColor | default: '' }}</p>",
      });
      expect(await variableChecks(workspace)).toEqual([
        expect.objectContaining({
          level: "warning",
          message:
            'Slot "body" (en-US) of booking.stay uses tenant.name, theme.accentColor, which its schema doesn\'t declare',
        }),
      ]);
    });

    test("let a Body design's Elements read them", async () => {
      const workspace = await workspaceWith(api, { body: "<p>Classic</p>" });
      await put(workspace, `/v1/templates/${template}/body-design`, {
        design: {
          version: 1,
          elements: [
            {
              id: "el_name",
              type: "conditional",
              condition: { variable: "theme.senderName" },
              children: [{ id: "el_text", type: "text" }],
            },
            { id: "el_cta", type: "button", url: "{{ theme.logoUrl }}" },
          ],
        },
      });
      const slots = `/v1/templates/${template}/slots`;
      await put(workspace, `${slots}/el_text.text/en-US`, {
        value: "<p>Welcome to {{ theme.senderName }}</p>",
      });
      await put(workspace, `${slots}/el_cta.label/en-US`, { value: "{{ theme.senderName }}" });
      await put(workspace, "/v1/theme/logoUrl", { value: "https://acme.example/logo.png" });
      await put(workspace, "/v1/theme/senderName", { value: "Acme" });
      await publish(workspace);

      const email = await render(api, workspace);
      expect(email.html).toContain("Welcome to Acme");
      expect(email.html).toContain('href="https://acme.example/logo.png"');
    });
  });
});
