/**
 * Rotating the bundle signing key (docs/runbook.md): after the API switches to a new key, every
 * Workspace's current manifest is re-signed with it, so an SDK that trusts only the new key
 * still loads bundles nobody has published since.
 */
import { createLivery } from "liverymail";
import { afterAll, beforeAll, expect, test } from "vitest";
import { resignCurrentManifests } from "../src/resign.ts";
import { createBundleSigner, generateSigningKey } from "../src/signing.ts";
import { createMemoryBundleStore } from "../src/storage/bundle-store.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const bundles = createMemoryBundleStore();
let api: TestApi;
beforeAll(async () => {
  api = await createTestApi({ bundles });
});
afterAll(() => api.close());

async function published(name: string): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace(name);
  const responses = [
    await workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: {} }),
    await workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
    await workspace.put("/v1/templates/welcome/slots/body/en-US", { value: `<p>${name}</p>` }),
    await workspace.owner.post("/v1/publish"),
  ];
  expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 201]);
  return workspace;
}

async function render(workspace: WorkspaceSession, publicKeys: Readonly<Record<string, string>>) {
  const livery = createLivery({
    apiKey: await workspace.sdkKey(),
    baseUrl: BASE_URL,
    fetch: api.fetch,
    publicKeys,
    cacheDir: false,
  });
  return livery.render({ template: "welcome", data: {} }).finally(() => livery.close());
}

test("re-signed manifests verify under the new key alone, and not under the old one", async () => {
  const acme = await published("Acme");
  const globex = await published("Globex");
  const oldKeys = api.publicKeys;
  const next = createBundleSigner(generateSigningKey("livery-next"));

  const result = await resignCurrentManifests({ db: api.db, bundles, signer: next }, [
    acme.workspaceId,
    globex.workspaceId,
    "00000000-0000-4000-8000-000000000000",
  ]);

  expect(result).toEqual({ resigned: 2, skipped: 1 });
  expect((await render(acme, next.publicKeys)).html).toContain("<p>Acme</p>");
  expect((await render(globex, next.publicKeys)).html).toContain("<p>Globex</p>");
  await expect(render(acme, oldKeys)).rejects.toThrow(/signed with key "livery-next"/);
});
