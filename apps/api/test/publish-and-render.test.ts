import { fileURLToPath } from "node:url";
import { runCli } from "@liverymail/cli";
import type { Bundle, BundleManifest } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const templatesFile = fileURLToPath(new URL("./fixtures/livery.templates.ts", import.meta.url));
const data = { firstName: "Ada", reference: "B-1042", date: "12 May" };

async function setDrafts(workspace: WorkspaceSession, body: string): Promise<void> {
  const responses = await Promise.all([
    workspace.put("/v1/theme/primaryColor", { value: "#0a7d5c" }),
    workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
      value: "Booking {{ reference }} is confirmed",
    }),
    workspace.put("/v1/templates/booking.confirmed/slots/preheader/en-US", {
      value: "See you soon",
    }),
    workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: body }),
  ]);
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
}

describe("push → draft → publish → SDK render()", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  async function workspaceWithPushedTemplate(): Promise<WorkspaceSession> {
    const workspace = await api.createWorkspace("Acme");
    const quiet = { write: () => true };
    const exitCode = await runCli(["push", "--file", templatesFile], {
      env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
      fetch: api.fetch,
      stdout: quiet,
      stderr: quiet,
    });
    expect(exitCode).toBe(0);
    return workspace;
  }

  async function sdkFor(workspace: WorkspaceSession) {
    return createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
  }

  test("render() returns the subject and HTML with the Theme value and the Slot's Liquid filled from the data", async () => {
    const workspace = await workspaceWithPushedTemplate();
    await setDrafts(workspace, "<p>Hi {{ firstName }}, see you on {{ date }}.</p>");

    const published = await workspace.owner.post("/v1/publish");
    expect(published.status).toBe(201);
    expect(await published.json()).toEqual({ version: 1, checks: [] });

    const email = await (await sdkFor(workspace)).render({ template: "booking.confirmed", data });
    expect(email.subject).toBe("Booking B-1042 is confirmed");
    expect(email.html).toContain("<p>Hi Ada, see you on 12 May.</p>");
    expect(email.html).toContain("#0a7d5c");
    expect(email.html).toMatch(/^<!doctype html>/i);
    expect(email.version).toBe(1);
  });

  test("Theme and Slot edits are drafts: recipients see them only after the next publish", async () => {
    const workspace = await workspaceWithPushedTemplate();
    await setDrafts(workspace, "<p>First draft</p>");
    await workspace.owner.post("/v1/publish");

    await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Second draft</p>",
    });
    const beforePublish = await (
      await sdkFor(workspace)
    ).render({ template: "booking.confirmed", data });
    expect(beforePublish.html).toContain("First draft");
    expect(beforePublish.html).not.toContain("Second draft");

    expect(await (await workspace.owner.post("/v1/publish")).json()).toEqual({
      version: 2,
      checks: [],
    });
    const afterPublish = await (
      await sdkFor(workspace)
    ).render({ template: "booking.confirmed", data });
    expect(afterPublish.html).toContain("Second draft");
    expect(afterPublish.version).toBe(2);
  });

  test("the published bundle holds compiled HTML with the Slot's Liquid placeholders intact", async () => {
    const workspace = await workspaceWithPushedTemplate();
    await setDrafts(workspace, '<p>Hi {{ firstName | default: "there" }}</p>');
    await workspace.owner.post("/v1/publish");

    const manifest = (await (await workspace.get("/v1/bundle")).json()) as BundleManifest;
    const bundle = (await (
      await workspace.get(`/v1/bundle/files/${manifest.sha256}`)
    ).json()) as Bundle;
    const email = bundle.default.templates["booking.confirmed"]!.locales["en-US"]!;

    expect(email.subject).toBe("Booking {{ reference }} is confirmed");
    expect(email.html).toContain('<p>Hi {{ firstName | default: "there" }}</p>');
    expect(email.html).not.toContain("<mj-");
    expect(bundle.default.theme.primaryColor).toBe("#0a7d5c");
  });

  test("the manifest answers If-None-Match with 304 until something new is published", async () => {
    const workspace = await workspaceWithPushedTemplate();
    expect((await workspace.get("/v1/bundle")).status).toBe(404);

    await setDrafts(workspace, "<p>One</p>");
    await workspace.owner.post("/v1/publish");
    const first = await workspace.get("/v1/bundle");
    const etag = first.headers.get("etag");
    expect(first.status).toBe(200);
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);

    const unchanged = await workspace.get("/v1/bundle", { "if-none-match": etag! });
    expect(unchanged.status).toBe(304);
    expect(await unchanged.text()).toBe("");

    await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", {
      value: "<p>Two</p>",
    });
    await workspace.owner.post("/v1/publish");
    const changed = await workspace.get("/v1/bundle", { "if-none-match": etag! });
    expect(changed.status).toBe(200);
    expect(((await changed.json()) as BundleManifest).version).toBe(2);
  });

  test("a Workspace can't fetch another Workspace's bundle file, even by hash", async () => {
    const a = await workspaceWithPushedTemplate();
    const b = await workspaceWithPushedTemplate();
    await setDrafts(b, "<p>B only</p>");
    await b.owner.post("/v1/publish");
    const { sha256 } = (await (await b.get("/v1/bundle")).json()) as BundleManifest;

    expect((await a.get(`/v1/bundle/files/${sha256}`)).status).toBe(404);
  });
});
