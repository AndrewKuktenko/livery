import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const data = { firstName: "Ada", reference: "B-1042", date: "12 May" };

async function publishBody(api: TestApi, body: string): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme", classic);
  const quiet = { write: () => true };
  const pushed = await runCli(["push", "--file", templatesFile], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: quiet,
    stderr: quiet,
  });
  expect(pushed).toBe(0);
  const drafts = await Promise.all([
    workspace.put("/v1/theme/footer", { value: "Acme Ltd, 1 Main St" }),
    workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
      value: "Booking {{ reference }} is confirmed",
    }),
    workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: body }),
  ]);
  expect(drafts.map((r) => r.status)).toEqual([200, 200, 200]);
  expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
  return workspace;
}

describe("plain-text bodies generated at publish", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function render(workspace: WorkspaceSession) {
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    try {
      return await livery.render({ template: "booking.confirmed", data });
    } finally {
      livery.close();
    }
  }

  test("render() returns a plain-text body with the Slot's Liquid filled from the data and the Layout's text", async () => {
    const workspace = await publishBody(
      api,
      "<h1>Hello {{ firstName }}</h1><p>See you on <b>{{ date }}</b>.</p>",
    );

    const email = await render(workspace);

    expect(email.text).toBe("Hello Ada\n\nSee you on 12 May.\n\nAcme Ltd, 1 Main St");
  });

  test("links keep their URL, images are left out and markup never leaks into the text", async () => {
    const workspace = await publishBody(
      api,
      [
        '<p>Manage <a href="https://acme.example/b/{{ reference }}">your booking</a>.</p>',
        '<img src="https://acme.example/map.png" alt="Map">',
        "<p>Tom &amp; Jerry &lt;3</p>",
      ].join(""),
    );

    const email = await render(workspace);

    expect(email.text).toBe(
      "Manage your booking [https://acme.example/b/B-1042].\n\nTom & Jerry <3\n\nAcme Ltd, 1 Main St",
    );
  });

  test("Liquid tags around blocks leave no stray blank lines when they render nothing", async () => {
    const workspace = await publishBody(
      api,
      "<p>Hi {{ firstName }}</p>{% if coupon %}<p>Use {{ coupon }}</p>{% endif %}<p>Bye</p>",
    );

    const email = await render(workspace);

    expect(email.text).toBe("Hi Ada\n\nBye\n\nAcme Ltd, 1 Main St");
  });
});
