import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createMemoryBundleStore } from "../src/storage/bundle-store.ts";
import { createMemoryImageStore, createR2ImageStore } from "../src/storage/image-store.ts";
import { createR2Bucket, createR2BundleStore } from "../src/storage/r2.ts";
import { createFakeR2, FAKE_R2, type FakeR2 } from "./fake-r2.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

/**
 * A deleted Account's stored files go with it (docs/adr/0120): its Workspaces' published bundles
 * and manifests, and the images uploaded in them and in the Account itself. The privacy policy
 * and the DPA promise it.
 */

const PUBLIC_IMAGES = "https://images.livery.test";

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function png() {
  const form = new FormData();
  form.set("file", new File([PNG], "logo.png", { type: "image/png" }));
  return form;
}

async function uploadAndPublish(workspace: WorkspaceSession) {
  const uploaded = await workspace.fetch(new URL("/v1/images", BASE_URL), {
    method: "POST",
    body: png(),
  });
  expect(uploaded.status).toBe(201);
  const responses = [
    await workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: {} }),
    await workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
    await workspace.put("/v1/templates/welcome/slots/body/en-US", { value: "<p>Welcome</p>" }),
    await workspace.owner.post("/v1/publish"),
  ];
  expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 201]);
}

async function deleteAccount(workspace: Awaited<ReturnType<TestApi["createWorkspace"]>>) {
  const listed = await workspace.owner.get("/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string; name: string }[] };
  const { name } = accounts.find((account) => account.accountId === workspace.accountId)!;
  const deleted = await workspace.owner
    .in("")
    .delete(`/v1/accounts/${workspace.accountId}`, { name });
  expect(deleted.status).toBe(204);
}

/** The keys a bucket holds under an Account's or a Workspace's ID. */
const keysOf = (bucket: FakeR2, owner: string) =>
  [...bucket.objects.keys()].filter((key) => key.startsWith(`${owner}/`));

describe("a deleted Account's stored files", () => {
  let api: TestApi;
  let bundles: FakeR2;
  let images: FakeR2;

  beforeAll(async () => {
    bundles = createFakeR2();
    images = createFakeR2();
    api = await createTestApi({
      bundles: createR2BundleStore({ ...FAKE_R2, fetch: bundles.fetch }),
      images: createR2ImageStore(
        createR2Bucket({ ...FAKE_R2, fetch: images.fetch }),
        PUBLIC_IMAGES,
      ),
    });
  });
  afterAll(() => api.close());

  test("go from storage: every Workspace's bundles, manifests and images, and the Account's own images", async () => {
    const maple = await api.createWorkspace("Maple Court", classic);
    const harborMade = await maple.owner.post("/v1/workspaces", { name: "Harbor House" });
    const { workspaceId: harborId } = (await harborMade.json()) as { workspaceId: string };
    await uploadAndPublish(maple);
    const inHarbor = await maple.owner.in(harborId).postForm("/v1/images", png());
    expect(inHarbor.status).toBe(201);
    const ofAccount = await maple.owner.postForm(`/v1/accounts/${maple.accountId}/images`, png());
    expect(ofAccount.status).toBe(201);
    // Another Account's files stay.
    const elsewhere = await api.createWorkspace("Elsewhere", classic);
    await uploadAndPublish(elsewhere);
    expect(keysOf(bundles, maple.workspaceId).length).toBeGreaterThanOrEqual(2);
    expect(keysOf(images, maple.workspaceId)).toHaveLength(1);
    expect(keysOf(images, harborId)).toHaveLength(1);
    expect(keysOf(images, maple.accountId)).toHaveLength(1);
    const kept = {
      bundles: keysOf(bundles, elsewhere.workspaceId),
      images: keysOf(images, elsewhere.workspaceId),
    };

    await deleteAccount(maple);
    await api.jobsDone();

    for (const owner of [maple.workspaceId, harborId, maple.accountId]) {
      expect(keysOf(bundles, owner)).toEqual([]);
      expect(keysOf(images, owner)).toEqual([]);
    }
    expect(keysOf(bundles, elsewhere.workspaceId)).toEqual(kept.bundles);
    expect(keysOf(images, elsewhere.workspaceId)).toEqual(kept.images);
    expect(kept.bundles.length).toBeGreaterThanOrEqual(2);
  });

  test("go on a later try when storage fails the first time", async () => {
    const maple = await api.createWorkspace("Maple Court", classic);
    await uploadAndPublish(maple);
    images.failNext(500);
    await deleteAccount(maple);
    await api.jobsDone();

    expect(keysOf(bundles, maple.workspaceId)).toEqual([]);
    expect(keysOf(images, maple.workspaceId)).toEqual([]);
  });
});

describe("a bucket's listing", () => {
  test("is read to its end, a page at a time", async () => {
    const r2 = createFakeR2({ pageSize: 2 });
    const bucket = createR2Bucket({ ...FAKE_R2, fetch: r2.fetch });
    const owner = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
    for (const name of ["a", "b", "c", "d", "e"]) {
      await bucket.put(`${owner}/${name}.png`, PNG, "image/png");
    }
    await bucket.put("0b7c2d4e-1a3f-4e5d-9c8b-7a6f5e4d3c2b/a.png", PNG, "image/png");

    expect(await bucket.list(`${owner}/`)).toEqual(
      ["a", "b", "c", "d", "e"].map((name) => `${owner}/${name}.png`),
    );
    expect(r2.requests.filter((request) => request.method === "GET")).toHaveLength(3);
  });

  test("removing a file that is already gone is no failure, and a refusal is", async () => {
    const r2 = createFakeR2();
    const bucket = createR2Bucket({ ...FAKE_R2, fetch: r2.fetch });

    await expect(bucket.remove("nobody/nothing.png")).resolves.toBeUndefined();
    r2.failNext(403);
    await expect(bucket.remove("nobody/nothing.png")).rejects.toThrow(/R2 DELETE .* failed: 403/);
  });
});

describe("removing all of an owner's files", () => {
  // An empty or partial prefix would match other Accounts' files, or every file there is.
  test.each(["", "/", "6f9619ff", "6f9619ff-8b86-4011-b42d-00c04fc964ff/bundles"])(
    "is refused for %j, which isn't an Account's or a Workspace's ID",
    async (owner) => {
      await expect(createMemoryBundleStore().removeAll(owner)).rejects.toThrow(/not an ID/);
      await expect(createMemoryImageStore(`${BASE_URL}/images`).removeAll(owner)).rejects.toThrow(
        /not an ID/,
      );
      const r2 = createFakeR2();
      await expect(
        createR2BundleStore({ ...FAKE_R2, fetch: r2.fetch }).removeAll(owner),
      ).rejects.toThrow(/not an ID/);
      expect(r2.requests).toEqual([]);
    },
  );
});
