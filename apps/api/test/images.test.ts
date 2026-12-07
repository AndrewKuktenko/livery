import { MAX_IMAGE_BYTES } from "@livery/contract";
import { createLivery } from "liverymail";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createR2ImageStore } from "../src/storage/image-store.ts";
import { createR2Bucket } from "../src/storage/r2.ts";
import { createFakeR2, FAKE_R2, type FakeR2 } from "./fake-r2.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";
import { classic } from "./fixtures/classic-layout.ts";

/** The public bucket's custom domain. */
const PUBLIC_IMAGES = "https://images.livery.test";

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** A PNG of exactly `size` bytes (the 1×1 PNG, zero-padded). */
function padded(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return bytes;
}

function upload(
  workspace: Pick<WorkspaceSession, "fetch">,
  bytes: Uint8Array,
  type = "image/png",
  name = "logo.png",
) {
  const form = new FormData();
  form.set("file", new File([bytes], name, { type }));
  return workspace.fetch(new URL("/v1/images", BASE_URL), { method: "POST", body: form });
}

describe("image uploads", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi();
  });
  afterAll(() => api.close());

  test("an uploaded PNG gets a permanent URL that serves the same bytes", async () => {
    const workspace = await api.createWorkspace("Acme", classic);

    const response = await upload(workspace, PNG);

    expect(response.status).toBe(201);
    const { url, contentType, bytes } = (await response.json()) as {
      url: string;
      contentType: string;
      bytes: number;
    };
    expect(contentType).toBe("image/png");
    expect(bytes).toBe(PNG.byteLength);
    const served = await api.fetch(url);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG);
  });

  test.each([
    ["an SVG", '<svg xmlns="http://www.w3.org/2000/svg"/>', "image/svg+xml", "logo.svg"],
    ["HTML named and typed as a PNG", "<script>alert(1)</script>", "image/png", "logo.png"],
    ["a WebP", "RIFF\0\0\0\0WEBPVP8 ", "image/webp", "logo.webp"],
  ])("%s is refused: only PNG, JPEG and GIF go in emails", async (_, content, type, name) => {
    const workspace = await api.createWorkspace("Acme", classic);

    const response = await upload(workspace, new TextEncoder().encode(content), type, name);

    expect(response.status).toBe(415);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "unsupported_image",
    );
  });

  test("an image the dev API hosts over http previews and publishes; one hosted elsewhere over http doesn't", async () => {
    const workspace = await api.createWorkspace("Acme", classic);
    const { url } = (await (await upload(workspace, PNG)).json()) as { url: string };
    expect(url.startsWith("http://")).toBe(true);
    const data = { firstName: "Ada" };
    for (const [path, body] of [
      ["/v1/theme/logoUrl", { value: url }],
      ["/v1/templates/welcome", { schema: { type: "object" }, sample: data }],
      ["/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }],
      ["/v1/templates/welcome/slots/body/en-US", { value: "<p>Hi</p>" }],
    ] as const) {
      expect((await workspace.put(path, body)).status).toBe(200);
    }

    const preview = await workspace.post("/v1/preview", { template: "welcome", locale: "en-US" });
    expect(preview.status).toBe(200);
    expect(((await preview.json()) as { html: string }).html).toContain(`src="${url}"`);
    expect(
      ((await (await workspace.post("/v1/checks")).json()) as { passed: boolean }).passed,
    ).toBe(true);
    expect((await workspace.owner.post("/v1/publish")).status).toBe(201);

    await workspace.put("/v1/theme/logoUrl", { value: "http://elsewhere.test/images/logo.png" });
    expect(
      (await workspace.post("/v1/preview", { template: "welcome", locale: "en-US" })).status,
    ).toBe(422);
  });

  test("a JPEG and a GIF are accepted, typed by their bytes", async () => {
    const workspace = await api.createWorkspace("Acme", classic);
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

    const jpegUpload = await upload(workspace, jpeg, "application/octet-stream", "photo");
    const gifUpload = await upload(workspace, gif, "image/png", "spinner.png");

    expect(jpegUpload.status).toBe(201);
    const jpegBody = (await jpegUpload.json()) as { url: string; contentType: string };
    expect(jpegBody.contentType).toBe("image/jpeg");
    expect(jpegBody.url).toMatch(/\.jpg$/);
    expect(gifUpload.status).toBe(201);
    const gifBody = (await gifUpload.json()) as { url: string; contentType: string };
    expect(gifBody.contentType).toBe("image/gif");
    expect(gifBody.url).toMatch(/\.gif$/);
  });

  test("an image over the size limit is refused with 413, and one at the limit is stored", async () => {
    const workspace = await api.createWorkspace("Acme", classic);

    const tooLarge = await upload(workspace, padded(MAX_IMAGE_BYTES + 1));
    const atLimit = await upload(workspace, padded(MAX_IMAGE_BYTES));

    expect(tooLarge.status).toBe(413);
    const { error } = (await tooLarge.json()) as { error: { code: string; message: string } };
    expect(error.code).toBe("image_too_large");
    expect(error.message).toContain("1 MB");
    expect(atLimit.status).toBe(201);
  });

  test("a request body far over the limit is cut off without being read whole", async () => {
    const workspace = await api.createWorkspace("Acme", classic);
    let sent = 0;
    const chunk = new Uint8Array(64 * 1024);
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        if (sent > 50 * MAX_IMAGE_BYTES) controller.close();
        else controller.enqueue(chunk);
      },
    });

    const response = await workspace.fetch(new URL("/v1/images", BASE_URL), {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: endless,
      duplex: "half",
    });

    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(5 * MAX_IMAGE_BYTES);
  });

  test("an upload with no file is refused", async () => {
    const workspace = await api.createWorkspace("Acme", classic);

    const response = await workspace.fetch(new URL("/v1/images", BASE_URL), {
      method: "POST",
      body: new FormData(),
    });

    expect(response.status).toBe(400);
  });
});

describe("image uploads with R2 as the image store", () => {
  let api: TestApi;
  let r2: FakeR2;
  beforeAll(async () => {
    r2 = createFakeR2();
    api = await createTestApi({
      images: createR2ImageStore(createR2Bucket({ ...FAKE_R2, fetch: r2.fetch }), PUBLIC_IMAGES),
    });
  });
  afterAll(() => api.close());

  test("an upload lands in the bucket, and its https URL goes from the Theme into sent emails", async () => {
    const workspace = await api.createWorkspace("Acme", classic);

    const uploaded = await upload(workspace, PNG);
    expect(uploaded.status).toBe(201);
    const { url } = (await uploaded.json()) as { url: string };
    expect(url).toMatch(
      new RegExp(`^${PUBLIC_IMAGES}/${workspace.workspaceId}/[0-9a-f]{64}\\.png$`),
    );
    const object = r2.objects.get(url.slice(PUBLIC_IMAGES.length + 1));
    expect(object?.contentType).toBe("image/png");
    expect(Buffer.from(object!.body)).toEqual(PNG);

    const data = { firstName: "Ada" };
    const responses = [
      await workspace.put("/v1/theme/logoUrl", { value: url }),
      await workspace.put("/v1/theme/senderName", { value: "Acme" }),
      await workspace.put("/v1/templates/welcome", { schema: { type: "object" }, sample: data }),
      await workspace.put("/v1/templates/welcome/slots/subject/en-US", { value: "Hi" }),
      await workspace.put("/v1/templates/welcome/slots/body/en-US", { value: "<p>Hi</p>" }),
      await workspace.owner.post("/v1/publish"),
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 201]);
    const livery = createLivery({
      apiKey: await workspace.sdkKey(),
      baseUrl: BASE_URL,
      fetch: api.fetch,
      publicKeys: api.publicKeys,
      cacheDir: false,
    });
    expect((await livery.render({ template: "welcome", data })).html).toContain(`src="${url}"`);
    livery.close();
  });

  test("the same image uploaded twice keeps one URL; another Workspace gets its own", async () => {
    const acme = await api.createWorkspace("Acme", classic);
    const globex = await api.createWorkspace("Globex", classic);

    const urls: string[] = [];
    for (const workspace of [acme, acme, globex]) {
      const response = await upload(workspace, PNG);
      urls.push(((await response.json()) as { url: string }).url);
    }

    expect(urls[1]).toBe(urls[0]);
    expect(urls[2]).not.toBe(urls[0]);
    expect(urls[2]).toContain(`/${globex.workspaceId}/`);
  });

  test("the editor learns the upload limits and where uploaded images are hosted", async () => {
    const workspace = await api.createWorkspace("Acme", classic);

    const response = await workspace.get("/v1/images");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      hostedAt: PUBLIC_IMAGES,
      maxBytes: MAX_IMAGE_BYTES,
      contentTypes: ["image/png", "image/jpeg", "image/gif"],
    });
  });

  test("an R2 outage fails the upload instead of returning a URL that won't load", async () => {
    const workspace = await api.createWorkspace("Acme", classic);
    r2.failNext(500);

    const response = await upload(workspace, PNG);

    expect(response.status).toBe(500);
  });

  test("an SDK key can't upload images", async () => {
    const workspace = await api.createWorkspace("Acme", classic);
    const sdkKey = await workspace.owner.createKey("send");

    const response = await upload(workspace.withKey(sdkKey), PNG);

    expect(response.status).toBe(403);
  });
});
