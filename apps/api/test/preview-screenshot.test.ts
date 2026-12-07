/**
 * Preview screenshots (spec #1 story 65): `POST /v1/preview` with `screenshot` also returns a PNG
 * of the email's HTML, rendered on the API. The renderer is a dependency of the app; these tests
 * inject a fake one, and `apps/editor/e2e/screenshot.spec.ts` checks the real Chromium one.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ownImageKey, type ScreenshotRenderer } from "../src/screenshots.ts";
import type { ImageHost } from "../src/storage/image-store.ts";
import { BASE_URL, createTestApi, type TestApi, type WorkspaceSession } from "./harness.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/** Records what it was asked to render, and the image store it was handed; returns `PNG`. */
function fakeRenderer() {
  const captured: { html: string; width: number }[] = [];
  const handed: { images?: ImageHost } = {};
  const renderer: ScreenshotRenderer = {
    async capture(html, { width, images }) {
      captured.push({ html, width });
      handed.images = images;
      return PNG;
    },
  };
  return { renderer, captured, handed };
}

async function workspaceWithEmail(api: TestApi): Promise<WorkspaceSession> {
  const workspace = await api.createWorkspace("Acme");
  const put = async (path: string, body: unknown) =>
    expect((await workspace.put(path, body)).status).toBe(200);
  await put("/v1/templates/booking.confirmed", {
    schema: { type: "object" },
    sample: { firstName: "Ada" },
  });
  await put("/v1/templates/booking.confirmed/slots/subject/en-US", { value: "Booked" });
  await put("/v1/templates/booking.confirmed/slots/body/en-US", {
    value: "<p>Hi {{ firstName }}</p>",
  });
  return workspace;
}

interface PreviewBody {
  html: string;
  screenshot?: { mimeType: string; width: number; data: string };
  screenshotError?: { code: string; message: string };
}

describe("preview screenshots", () => {
  const fake = fakeRenderer();
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ screenshots: fake.renderer });
  });
  afterAll(() => api.close());

  test("a preview comes with a PNG of exactly its HTML, at the mobile or desktop width", async () => {
    const workspace = await workspaceWithEmail(api);
    fake.captured.length = 0;

    const mobile = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      screenshot: "mobile",
    });
    const desktop = await workspace.post("/v1/preview", {
      template: "booking.confirmed",
      screenshot: "desktop",
    });

    expect([mobile.status, desktop.status]).toEqual([200, 200]);
    const body = (await mobile.json()) as PreviewBody;
    expect(body.html).toContain("Hi Ada");
    expect(body.screenshot).toEqual({
      mimeType: "image/png",
      width: 375,
      data: Buffer.from(PNG).toString("base64"),
    });
    expect(((await desktop.json()) as PreviewBody).screenshot?.width).toBe(800);
    expect(fake.captured).toEqual([
      { html: body.html, width: 375 },
      { html: body.html, width: 800 },
    ]);
  });

  test("the renderer reads the Workspace's uploaded images from the store, not the network", async () => {
    const workspace = await workspaceWithEmail(api);
    const form = new FormData();
    form.set("file", new File([PNG], "logo.png", { type: "image/png" }));
    const uploaded = await workspace.fetch(new URL("/v1/images", BASE_URL), {
      method: "POST",
      body: form,
    });
    expect(uploaded.status).toBe(201);
    const { url } = (await uploaded.json()) as { url: string };

    await workspace.post("/v1/preview", { template: "booking.confirmed", screenshot: "mobile" });

    const images = fake.handed.images!;
    const key = ownImageKey(url, images.hostedAt);
    expect(key).toBeDefined();
    expect(await images.read(key!)).toEqual(PNG);
  });

  test("no screenshot is taken unless asked for", async () => {
    const workspace = await workspaceWithEmail(api);
    fake.captured.length = 0;

    const response = await workspace.post("/v1/preview", { template: "booking.confirmed" });

    const body = (await response.json()) as PreviewBody;
    expect(body.screenshot).toBeUndefined();
    expect(body.screenshotError).toBeUndefined();
    expect(fake.captured).toEqual([]);
  });

  test("when the renderer fails, the preview still comes back, with the reason", async () => {
    const failing = await createTestApi({
      screenshots: {
        capture: () => Promise.reject(new Error("Target page crashed")),
      },
    });
    try {
      const workspace = await workspaceWithEmail(failing);

      const response = await workspace.post("/v1/preview", {
        template: "booking.confirmed",
        screenshot: "desktop",
      });

      expect(response.status).toBe(200);
      const body = (await response.json()) as PreviewBody;
      expect(body.html).toContain("Hi Ada");
      expect(body.screenshot).toBeUndefined();
      expect(body.screenshotError).toEqual({
        code: "screenshot_failed",
        message: expect.stringContaining("Target page crashed"),
      });
    } finally {
      await failing.close();
    }
  });

  test("an API without a browser still previews, and says screenshots are unavailable", async () => {
    const noBrowser = await createTestApi();
    try {
      const workspace = await workspaceWithEmail(noBrowser);

      const response = await workspace.post("/v1/preview", {
        template: "booking.confirmed",
        screenshot: "mobile",
      });

      expect(response.status).toBe(200);
      const body = (await response.json()) as PreviewBody;
      expect(body.html).toContain("Hi Ada");
      expect(body.screenshotError).toMatchObject({ code: "screenshot_unavailable" });
    } finally {
      await noBrowser.close();
    }
  });
});
