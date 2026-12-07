/**
 * A Brand colour is one every email can be built with: a hex value, `rgb()`/`rgba()` with commas,
 * or a colour's name. Anything else is refused when it's saved, in plain words, and a value stored
 * before that was checked falls back to Livery's default rather than failing every publish.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { withWorkspace } from "../src/db/client.ts";
import { themeOverrides } from "../src/db/schema.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const template = "booking.confirmed";
const slotPath = (slot: string) => `/v1/templates/${template}/slots/${slot}/en-US`;

const REFUSED = [
  "notacolour",
  "",
  "   ",
  "oklch(70% 0.1 200)",
  "rgb(1 2 3)",
  "rgb(1 2 3 / 50%)",
  "hsl(200, 50%, 50%)",
  "#12345",
  "#11223344",
  "{{ theme.primaryColor }}",
  "inherit",
];
const ACCEPTED = [
  "#abc",
  "#AABBCC",
  "rgb(1, 2, 3)",
  "rgba(1,2,3,0.5)",
  "Tomato",
  "rebeccapurple",
  "transparent",
  "  #fdf6ec ",
];
const COLOUR_FIELDS = ["primaryColor", "backgroundColor", "cardColor", "textColor"];

async function ok(response: Promise<Response>): Promise<Response> {
  const settled = await response;
  if (settled.status >= 300) throw new Error(`${settled.status}: ${await settled.text()}`);
  return settled;
}

async function refusal(response: Promise<Response>): Promise<string> {
  const settled = await response;
  expect(settled.status).toBe(400);
  return ((await settled.json()) as { error: { message: string } }).error.message;
}

describe("Theme colours", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceWithEmail(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Harbour");
    await ok(
      workspace.put(`/v1/templates/${template}`, {
        schema: { type: "object", properties: {} },
        sample: {},
      }),
    );
    await ok(workspace.put(slotPath("subject"), { value: "Your booking" }));
    await ok(
      workspace.put(`/v1/templates/${template}/body-design`, {
        design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
      }),
    );
    await ok(workspace.put(slotPath("el_hi.text"), { value: "<p>Hi</p>" }));
    return workspace;
  }

  async function html(workspace: WorkspaceSession): Promise<string> {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return (await livery.render({ template, data: {} })).html;
    } finally {
      livery.close();
    }
  }

  test("a value no email can be built with is refused in plain words, on every colour", async () => {
    const workspace = await api.createWorkspace("Harbour");
    for (const value of REFUSED) {
      const message = await refusal(workspace.put("/v1/theme/cardColor", { value }));
      expect(message).toMatch(/colour/);
      expect(message).toMatch(/#2b4fb8/);
      expect(message).not.toMatch(/MJML|mj-|attribute/i);
    }
    for (const field of COLOUR_FIELDS) {
      await refusal(workspace.put(`/v1/theme/${field}`, { value: "notacolour" }));
    }
    // The Account's Brand, which new Workspaces start from, takes the same colours only.
    const account = `/v1/accounts/${workspace.accountId}/theme`;
    const owner = workspace.owner.in("");
    expect(await refusal(owner.put(`${account}/cardColor`, { value: "rgb(1 2 3)" }))).toMatch(
      /colour/,
    );
    await ok(owner.put(`${account}/cardColor`, { value: "#fdf6ec" }));
    // Other fields are as free as they were.
    await ok(workspace.put("/v1/theme/senderName", { value: "notacolour" }));
  });

  test("every form that's accepted publishes", async () => {
    const workspace = await workspaceWithEmail();
    for (const value of ACCEPTED) {
      for (const field of COLOUR_FIELDS) await ok(workspace.put(`/v1/theme/${field}`, { value }));
      const published = await workspace.owner.post("/v1/publish");
      expect({ value, status: published.status }).toEqual({ value, status: 201 });
    }
    // A name is the colour whatever its capitals; spaces around a value don't reach the email.
    await ok(workspace.put("/v1/theme/cardColor", { value: " Tomato " }));
    await ok(workspace.put("/v1/theme/backgroundColor", { value: "#101010" }));
    await ok(workspace.owner.post("/v1/publish"));
    expect(await html(workspace)).toContain('bgcolor="tomato"');
  });

  test("a colour stored before they were checked falls back to the default: emails still publish", async () => {
    const workspace = await workspaceWithEmail();
    await withWorkspace(api.db, workspace.workspaceId, (tx) =>
      tx.insert(themeOverrides).values([
        { workspaceId: workspace.workspaceId, field: "cardColor", value: "oklch(70% 0.1 200)" },
        { workspaceId: workspace.workspaceId, field: "backgroundColor", value: "" },
        { workspaceId: workspace.workspaceId, field: "textColor", value: "notacolour" },
      ]),
    );
    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    const email = await html(workspace);
    expect(email).toContain('bgcolor="#ffffff"');
    expect(email).toContain("#f3f4f6");
    expect(email).not.toContain("oklch");
    expect(email).not.toContain("notacolour");
  });
});
