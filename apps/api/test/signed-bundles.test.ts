import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "@liverymail/cli";
import type { BundleManifest, BundleSnapshot } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const data = { firstName: "Ada", reference: "B-1042", date: "12 May" };
const input = { template: "booking.confirmed", data };
const offline: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));

async function publishedWorkspace(api: TestApi, body: string): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  const responses = [
    await workspace.put("/v1/templates/booking.confirmed", {
      schema: { type: "object" },
      sample: data,
    }),
    await workspace.put("/v1/templates/booking.confirmed/slots/subject/en-US", {
      value: "Booking {{ reference }}",
    }),
    await workspace.put("/v1/templates/booking.confirmed/slots/body/en-US", { value: body }),
    await workspace.owner.post("/v1/publish"),
  ];
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 201]);
  return workspace;
}

async function cli(api: TestApi, workspace: WorkspaceSession, argv: string[]) {
  let stdout = "";
  let stderr = "";
  const exitCode = await runCli([...argv, "--json"], {
    env: { LIVERY_API_KEY: workspace.apiKey, LIVERY_API_URL: BASE_URL },
    fetch: api.fetch,
    stdout: { write: (chunk: string) => (stdout += chunk) },
    stderr: { write: (chunk: string) => (stderr += chunk) },
  });
  return { exitCode, stdout: stdout && JSON.parse(stdout), stderr: stderr && JSON.parse(stderr) };
}

describe("signed bundles", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("publish signs the manifest under the API's key ID, and the SDK trusting that key renders it", async () => {
    const workspace = await publishedWorkspace(api, "<p>Hi {{ firstName }}</p>");

    const manifest = (await (await workspace.get("/v1/bundle")).json()) as BundleManifest;
    expect(manifest.keyId).toBe(Object.keys(api.publicKeys)[0]);
    expect(manifest.signature).toMatch(/^[\w-]{86}$/);

    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    expect((await livery.render(input)).html).toContain("<p>Hi Ada</p>");
    livery.close();
  });

  test("the signed manifest names its Workspace, and another Workspace's SDK refuses it", async () => {
    const acme = await publishedWorkspace(api, "<p>Acme</p>");
    const globex = await api.createWorkspace("Globex");
    const manifest = (await (await acme.get("/v1/bundle")).json()) as BundleManifest;
    expect(manifest.workspace).toBe(acme.workspaceId);

    // Globex's SDK, but every request answered with Acme's bundle, as a swapped bucket would.
    const livery = createLivery({
      apiKey: await globex.sdkKey(),
      baseUrl: BASE_URL,
      fetch: acme.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    await expect(livery.render(input)).rejects.toThrow(/signed for Workspace/);
    livery.close();
  });

  test("an SDK that trusts a different key refuses the bundle", async () => {
    const workspace = await publishedWorkspace(api, "<p>Hi</p>");
    const [keyId] = Object.keys(api.publicKeys);
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: { [keyId!]: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" },
      cacheDir: false,
    });

    await expect(livery.render(input)).rejects.toThrow(/signature/);
    livery.close();
  });
});

describe("livery snapshot", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("writes the current published bundle to a file the SDK renders from with no network", async () => {
    const workspace = await publishedWorkspace(api, "<p>Offline, {{ firstName }}</p>");
    const file = join(mkdtempSync(join(tmpdir(), "livery-snapshot-")), "livery.snapshot.json");

    const result = await cli(api, workspace, ["snapshot", "--out", file]);
    expect(result).toMatchObject({ exitCode: 0, stdout: { file, version: 1 } });

    const network = vi.fn<typeof fetch>(offline);
    const livery = createLivery({ snapshot: file, publicKeys: api.publicKeys, fetch: network });
    expect(await livery.render(input)).toMatchObject({ subject: "Booking B-1042", version: 1 });
    expect((await livery.render(input)).html).toContain("<p>Offline, Ada</p>");
    expect(network).not.toHaveBeenCalled();
    livery.close();
  });

  test("the SDK rejects a snapshot whose bundle was edited after it was written", async () => {
    const workspace = await publishedWorkspace(api, "<p>Original</p>");
    const file = join(mkdtempSync(join(tmpdir(), "livery-snapshot-")), "livery.snapshot.json");
    await cli(api, workspace, ["snapshot", "--out", file]);

    const snapshot = JSON.parse(readFileSync(file, "utf8")) as BundleSnapshot;
    snapshot.bundle = snapshot.bundle.replace("Original", "Injected");
    writeFileSync(file, JSON.stringify(snapshot));

    const livery = createLivery({ snapshot: file, publicKeys: api.publicKeys, fetch: offline });
    await expect(livery.render(input)).rejects.toThrow(/SHA-256/);
    livery.close();
  });

  test("fails with not_found when nothing is published", async () => {
    const workspace = await api.createWorkspace("Empty");
    const file = join(mkdtempSync(join(tmpdir(), "livery-snapshot-")), "livery.snapshot.json");

    const result = await cli(api, workspace, ["snapshot", "--out", file]);
    expect(result).toMatchObject({ exitCode: 1, stderr: { error: { code: "not_found" } } });
  });
});
