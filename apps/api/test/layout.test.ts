import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const data = { firstName: "Ada", reference: "B-1042", date: "12 May" };

/** The Workspace's current Layout, read through the API, with a line added above the body Slot. */
async function layoutWith(workspace: WorkspaceSession, line: string): Promise<string> {
  const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
  return mjml.replace("{{ slot.body }}", `<p>${line}</p>{{ slot.body }}`);
}

describe("the Workspace Layout", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceReadyToPublish(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    const quiet = { write: () => true };
    const exitCode = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(exitCode).toBe(0);
    for (const [slot, value] of [
      ["subject", "Booking {{ reference }}"],
      ["body", "<p>Hi {{ firstName }}</p>"],
    ]) {
      const response = await workspace.put(`/v1/templates/booking.confirmed/slots/${slot}/en-US`, {
        value,
      });
      expect(response.status).toBe(200);
    }
    return workspace;
  }

  /** Renders through a fresh SDK, so it reads the latest published Version. */
  async function render(workspace: WorkspaceSession) {
    return createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    }).render({ template: "booking.confirmed", data });
  }

  test("a new Workspace starts with the default Layout", async () => {
    const workspace = await api.createWorkspace("Acme");

    const response = await workspace.get("/v1/layout");

    expect(response.status).toBe(200);
    const { mjml } = (await response.json()) as { mjml: string };
    expect(mjml).toMatch(/^<mjml>/);
    for (const placeholder of [
      "{{ slot.body }}",
      "{{ theme.backgroundColor }}",
      "{{ theme.primaryColor }}",
    ]) {
      expect(mjml).toContain(placeholder);
    }
    // A shell: the logo and the footer are the design's Elements (ADR 0049).
    expect(mjml).not.toContain("theme.logoUrl");
    expect(mjml).not.toContain("theme.footer");
  });

  test("an edited Layout is a draft: recipients get it after the next publish", async () => {
    const workspace = await workspaceReadyToPublish();
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    const edited = await layoutWith(workspace, "Thanks for booking");
    const saved = await workspace.put("/v1/layout", { mjml: edited });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ mjml: edited, state: "draft" });
    expect(await (await workspace.get("/v1/layout")).json()).toEqual({ mjml: edited });

    const before = await render(workspace);
    expect(before.html).not.toContain("Thanks for booking");

    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);
    const after = await render(workspace);
    expect(after.html).toContain("Thanks for booking");
  });

  test("an Editor can draft the Layout", async () => {
    const workspace = await api.createWorkspace("Acme");
    const editor = await workspace.addMember("editor");

    const response = await editor.put("/v1/layout", { mjml: await layoutWith(workspace, "Hello") });

    expect(response.status).toBe(200);
  });

  test("an invalid Layout's MJML error names the line and tag, never the server's files", async () => {
    const workspace = await workspaceReadyToPublish();
    const { mjml } = (await (await workspace.get("/v1/layout")).json()) as { mjml: string };
    const nested =
      "<mj-section><mj-section><mj-column><mj-text>Nested</mj-text></mj-column></mj-section></mj-section>";
    const broken = mjml.replace(/<mj-body[^>]*>/, (body) => `${body}\n${nested}`);
    expect(broken).toContain(nested);
    expect((await workspace.put("/v1/layout", { mjml: broken })).status).toBe(200);

    const response = await workspace.owner.post("/v1/publish");

    expect(response.status).toBe(422);
    const { error } = (await response.json()) as {
      error: { message: string; checks: { check: string; message: string }[] };
    };
    const line = broken.split("\n").findIndex((text) => text.includes(nested)) + 1;
    expect(error.checks).toEqual([
      expect.objectContaining({
        check: "mjml",
        message: `MJML failed for booking.confirmed: Line ${line} (mj-section) — mj-section cannot be used inside mj-section, only inside: mj-attributes, mj-body, mj-wrapper`,
      }),
    ]);
    expect(JSON.stringify(error)).not.toContain(process.cwd());
  });

  test("an empty Layout is refused", async () => {
    const workspace = await api.createWorkspace("Acme");

    const response = await workspace.put("/v1/layout", { mjml: "" });

    expect(response.status).toBe(400);
  });
});
