import { createServer, type AddressInfo } from "node:net";
import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, test } from "@playwright/test";
import { apiUrl, asPerson, seedPerson } from "./seed.ts";

/**
 * The real screenshot renderer: the e2e API (`node ../api/src/main.ts`) takes preview
 * screenshots with the same Chromium `playwright install chromium` fetched for these tests.
 * Seam 1 (apps/api/test/preview-screenshot.test.ts) covers the rules with a fake renderer.
 */
test("the API renders a preview screenshot in Chromium: a PNG of the email at the asked-for width", async ({
  page,
}) => {
  const person = await seedPerson({
    Acme: {
      template: "booking.confirmed",
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
      slots: {
        subject: "Your booking",
        body: '<p style="font-size:40px">Hi {{ firstName }}</p><img src="https://10.0.0.1/x.png" alt="Logo">',
      },
    },
  });
  const { cookie } = person;

  const response = await fetch(new URL("/v1/preview", apiUrl), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie,
      [WORKSPACE_HEADER]: person.workspaces.Acme!,
    },
    body: JSON.stringify({ template: "booking.confirmed", screenshot: "mobile" }),
  });

  expect(response.status).toBe(200);
  const preview = (await response.json()) as {
    screenshot?: { mimeType: string; width: number; data: string };
    screenshotError?: unknown;
  };
  expect(preview.screenshotError).toBeUndefined();
  expect(preview.screenshot).toMatchObject({ mimeType: "image/png", width: 375 });
  const png = Buffer.from(preview.screenshot!.data, "base64");
  // PNG signature, then the IHDR chunk's width and height (big-endian).
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(png.readUInt32BE(16)).toBe(375);
  expect(png.readUInt32BE(20)).toBeGreaterThan(100);

  // Shown in a browser, it is the email: big enough to read, not a blank page.
  await page.setContent(
    `<img alt="Preview" src="data:image/png;base64,${preview.screenshot!.data}">`,
  );
  const shown = page.getByRole("img", { name: "Preview" });
  await expect(shown).toBeVisible();
  expect(await shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(375);
  expect(png.length).toBeGreaterThan(2000);
});

/** Stands in for an internal service: counts every connection opened to it. */
async function internalService() {
  const service = { port: "", connections: 0, close: () => {} };
  const server = createServer((socket) => {
    service.connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  service.port = String((server.address() as AddressInfo).port);
  service.close = () => server.close();
  return service;
}

async function screenshotOf(body: string) {
  const person = await seedPerson({
    Acme: {
      template: "booking.confirmed",
      schema: { type: "object" },
      sample: {},
      slots: { subject: "Hi", body },
    },
  });
  const response = await asPerson(person, person.workspaces.Acme!, "POST", "/v1/preview", {
    template: "booking.confirmed",
    screenshot: "mobile",
  });
  return (await response.json()) as { screenshot?: { data: string }; screenshotError?: unknown };
}

test("a preview screenshot never loads from Livery's own network, and stays the asked-for width", async () => {
  const internal = await internalService();
  try {
    const { port } = internal;
    const preview = await screenshotOf(
      [
        `<iframe src="http://127.0.0.1:${port}/iframe"></iframe>`,
        `<iframe src="https://localhost:${port}/iframe"></iframe>`,
        `<img src="https://localhost.:${port}/trailing-dot.png" alt="">`,
        `<img src="https://localhost:${port}/loopback.png" alt="">`,
        `<img src="https://[::ffff:127.0.0.1]:${port}/mapped.png" alt="">`,
        `<link rel="stylesheet" href="https://127.0.0.1:${port}/style.css">`,
        '<div style="width:5000px;height:20px">wide</div>',
      ].join(""),
    );

    expect(preview.screenshotError).toBeUndefined();
    const png = Buffer.from(preview.screenshot!.data, "base64");
    expect(png.readUInt32BE(16)).toBe(375);
    expect(internal.connections).toBe(0);
  } finally {
    internal.close();
  }
});

test("a preview screenshot shows the Workspace's own uploaded images", async ({ page }) => {
  const person = await seedPerson({
    Acme: {
      template: "booking.confirmed",
      schema: { type: "object" },
      sample: {},
      slots: { subject: "Hi" },
    },
  });
  const workspaceId = person.workspaces.Acme!;
  // A solid red picture, made in the browser.
  const red = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 120;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, 120, 120);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  const form = new FormData();
  form.set("file", new File([Buffer.from(red, "base64")], "red.png", { type: "image/png" }));
  const uploaded = await fetch(new URL("/v1/images", apiUrl), {
    method: "POST",
    headers: { cookie: person.cookie, origin: apiUrl, [WORKSPACE_HEADER]: workspaceId },
    body: form,
  });
  expect(uploaded.status).toBe(201);
  const { url } = (await uploaded.json()) as { url: string };
  await asPerson(person, workspaceId, "PUT", "/v1/templates/booking.confirmed/slots/body/en-US", {
    value: `<img src="${url}" width="120" height="120" alt="Red" style="display:block">`,
  });

  const response = await asPerson(person, workspaceId, "POST", "/v1/preview", {
    template: "booking.confirmed",
    screenshot: "mobile",
  });
  const preview = (await response.json()) as { screenshot?: { data: string } };

  // Somewhere in the screenshot is the red picture, not a broken-image icon.
  await page.setContent(
    `<img alt="Preview" src="data:image/png;base64,${preview.screenshot!.data}">`,
  );
  const reds = await page
    .getByRole("img", { name: "Preview" })
    .evaluate((img: HTMLImageElement) => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(img, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 240 && data[i + 1]! < 20 && data[i + 2]! < 20) count += 1;
      }
      return count;
    });
  expect(reds).toBeGreaterThan(100 * 100);
});

test("a meta refresh in the email can't navigate the screenshot to Livery's own network", async () => {
  const internal = await internalService();
  try {
    await screenshotOf(
      `<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${internal.port}/refresh"><p>Hi</p>`,
    );
    expect(internal.connections).toBe(0);
  } finally {
    internal.close();
  }
});
