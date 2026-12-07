import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createR2BundleStore } from "../src/storage/r2.ts";
import { createFakeR2, FAKE_R2, type FakeR2 } from "./fake-r2.ts";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

const workspaceA = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
const workspaceB = "0b7c2d4e-1a3f-4e5d-9c8b-7a6f5e4d3c2b";
const sha = "a".repeat(64);

function r2Store() {
  const r2 = createFakeR2();
  return { r2, store: createR2BundleStore({ ...FAKE_R2, fetch: r2.fetch }) };
}

describe("R2 bundle store", () => {
  test("a bundle file reads back byte for byte", async () => {
    const { store } = r2Store();
    const body = '{"format":1,"html":"<p>Grüße 👋</p>\\n  "}';

    await store.put(workspaceA, sha, body);

    expect(await store.get(workspaceA, sha)).toBe(body);
  });

  test("a bundle that was never stored reads as missing", async () => {
    const { store } = r2Store();

    expect(await store.get(workspaceA, sha)).toBeUndefined();
    expect(await store.getManifest(workspaceA, { number: 1, bundleSha256: sha })).toBeUndefined();
  });

  test("one Workspace can't read another's bundle, even knowing its hash", async () => {
    const { store } = r2Store();
    await store.put(workspaceA, sha, "{}");

    expect(await store.get(workspaceB, sha)).toBeUndefined();
  });

  test("a manifest is found by its Version number and bundle hash together", async () => {
    const { store } = r2Store();
    const other = "b".repeat(64);
    await store.putManifest(workspaceA, { number: 3, bundleSha256: sha }, '{"version":3}');
    await store.putManifest(workspaceA, { number: 3, bundleSha256: other }, '{"racing":true}');

    expect(await store.getManifest(workspaceA, { number: 3, bundleSha256: sha })).toBe(
      '{"version":3}',
    );
    expect(await store.getManifest(workspaceA, { number: 4, bundleSha256: sha })).toBeUndefined();
  });

  test("objects are stored as JSON under the Workspace's prefix", async () => {
    const { r2, store } = r2Store();
    await store.put(workspaceA, sha, "{}");

    expect(r2.objects.get(`${workspaceA}/bundles/${sha}.json`)?.contentType).toBe(
      "application/json",
    );
  });

  test("an R2 outage is an error, never a missing bundle", async () => {
    const { r2, store } = r2Store();
    await store.put(workspaceA, sha, "{}");
    r2.failNext(500);

    await expect(store.get(workspaceA, sha)).rejects.toThrow(/R2 GET .* 500 InternalError/);
  });

  test("wrong credentials fail loudly without revealing the secret", async () => {
    const r2 = createFakeR2();
    const store = createR2BundleStore({
      ...FAKE_R2,
      secretAccessKey: "not-the-secret",
      fetch: r2.fetch,
    });

    const failure = store.put(workspaceA, sha, "{}");

    await expect(failure).rejects.toThrow(/403 SignatureDoesNotMatch/);
    await expect(failure).rejects.not.toThrow(/not-the-secret/);
    expect(r2.objects.size).toBe(0);
  });
});

describe("publishing with R2 as the bundle store", () => {
  let api: TestApi;
  let r2: FakeR2;
  beforeAll(async () => {
    r2 = createFakeR2();
    api = await createTestApi({ bundles: createR2BundleStore({ ...FAKE_R2, fetch: r2.fetch }) });
  });
  afterAll(() => api.close());

  test("the SDK verifies and renders a bundle that went through R2", async () => {
    const workspace = await api.createWorkspace("Acme");
    const data = { firstName: "Zoë" };
    const responses = [
      await workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: data }),
      await workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
      await workspace.put("/v1/templates/welcome/slots/body/en-US", {
        value: "<p>Grüße, {{ firstName }} 👋</p>",
      }),
      await workspace.owner.post("/v1/publish"),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 201]);
    expect([...r2.objects.keys()].filter((key) => key.startsWith(workspace.workspaceId))).toEqual([
      expect.stringMatching(/\/bundles\/[0-9a-f]{64}\.json$/),
      expect.stringMatching(/\/manifests\/1-[0-9a-f]{64}\.json$/),
    ]);

    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    expect((await livery.render({ template: "welcome", data })).html).toContain(
      "<p>Grüße, Zoë 👋</p>",
    );
    livery.close();
  });
});
