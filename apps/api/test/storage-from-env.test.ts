import { describe, expect, test } from "vitest";
import { bundleStoreFromEnv, imageStoreFromEnv } from "../src/storage/from-env.ts";
import { createFakeR2, FAKE_R2 } from "./fake-r2.ts";

const r2Env = {
  LIVERY_R2_ENDPOINT: FAKE_R2.endpoint,
  LIVERY_R2_BUCKET: FAKE_R2.bucket,
  LIVERY_R2_ACCESS_KEY_ID: FAKE_R2.accessKeyId,
  LIVERY_R2_SECRET_ACCESS_KEY: FAKE_R2.secretAccessKey,
};
const sha = "c".repeat(64);
const workspaceId = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

describe("choosing the bundle store from the environment", () => {
  test("with the R2 variables set, bundles go to that bucket", async () => {
    const r2 = createFakeR2();
    const store = bundleStoreFromEnv(r2Env, { production: true, fetch: r2.fetch });

    await store.put(workspaceId, sha, "{}");

    expect(r2.objects.has(`${workspaceId}/bundles/${sha}.json`)).toBe(true);
  });

  test("production refuses to start without R2, naming every missing variable", () => {
    const { LIVERY_R2_BUCKET: _, LIVERY_R2_SECRET_ACCESS_KEY: __, ...partial } = r2Env;

    expect(() => bundleStoreFromEnv(partial, { production: true })).toThrow(
      "Set LIVERY_R2_BUCKET, LIVERY_R2_SECRET_ACCESS_KEY",
    );
    expect(() => bundleStoreFromEnv({}, { production: true })).toThrow(/LIVERY_R2_ENDPOINT/);
  });

  test("local development keeps bundles in memory when no R2 variable is set", async () => {
    const store = bundleStoreFromEnv({}, { production: false });

    await store.put(workspaceId, sha, "{}");

    expect(await store.get(workspaceId, sha)).toBe("{}");
  });
});

const imagesEnv = {
  ...r2Env,
  LIVERY_R2_BUCKET: "livery-bundles",
  LIVERY_R2_IMAGES_BUCKET: FAKE_R2.bucket,
  LIVERY_IMAGES_URL: "https://images.livery.test/",
};
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);

describe("choosing the image store from the environment", () => {
  test("with the R2 variables set, images go to their own public bucket, served from its domain", async () => {
    const r2 = createFakeR2();
    const store = imageStoreFromEnv(imagesEnv, {
      production: true,
      apiBaseUrl: "https://api.livery.test",
      fetch: r2.fetch,
    });

    await store.put(`${workspaceId}/${sha}.png`, png, "image/png");

    expect(r2.objects.get(`${workspaceId}/${sha}.png`)?.contentType).toBe("image/png");
    expect(store.hostedAt).toBe("https://images.livery.test");
    expect(store.get).toBeUndefined();
  });

  test("production refuses to start without the images bucket and its public URL", () => {
    const { LIVERY_R2_IMAGES_BUCKET: _, LIVERY_IMAGES_URL: __, ...partial } = imagesEnv;

    expect(() =>
      imageStoreFromEnv(partial, { production: true, apiBaseUrl: "https://api.livery.test" }),
    ).toThrow("Set LIVERY_R2_IMAGES_BUCKET, LIVERY_IMAGES_URL");
  });

  test("production refuses an images URL that isn't https: emails would fail the publish checks", () => {
    const env = { ...imagesEnv, LIVERY_IMAGES_URL: "http://images.livery.test" };

    expect(() =>
      imageStoreFromEnv(env, { production: true, apiBaseUrl: "https://api.livery.test" }),
    ).toThrow(/LIVERY_IMAGES_URL must be an https URL/);
  });

  test("production refuses to put images in the private bundle bucket", () => {
    const env = { ...imagesEnv, LIVERY_R2_IMAGES_BUCKET: imagesEnv.LIVERY_R2_BUCKET };

    expect(() =>
      imageStoreFromEnv(env, { production: true, apiBaseUrl: "https://api.livery.test" }),
    ).toThrow(/must not be the bundle bucket/);
  });

  test("local development keeps images in memory, served by the API", async () => {
    const store = imageStoreFromEnv({}, { production: false, apiBaseUrl: "http://localhost:8787" });

    await store.put(`${workspaceId}/${sha}.png`, png, "image/png");

    expect(store.hostedAt).toBe("http://localhost:8787/images");
    expect(await store.get?.(`${workspaceId}/${sha}.png`)).toEqual({
      bytes: png,
      contentType: "image/png",
    });
  });
});
