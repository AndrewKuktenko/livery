import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { BASE_URL, createTestApi, type TestApi } from "./harness.ts";

/** Stands in for `apps/editor/dist`: an index.html and one hashed asset. */
const editorDir = fileURLToPath(new URL("./fixtures/editor", import.meta.url));
const indexHtml = await readFile(`${editorDir}/index.html`, "utf8");

const unzipped = (response: Response) =>
  new Response(response.body!.pipeThrough(new DecompressionStream("gzip"))).text();

describe("the API serves the built editor on its own origin (production)", () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await createTestApi({ editorDir });
  });
  afterAll(() => api.close());

  const get = (path: string) => api.fetch(`${BASE_URL}${path}`);

  test("an editor route gets index.html, never cached, so a deploy reaches the next page load", async () => {
    for (const path of ["/", "/sign-in", "/w/6f9619ff/templates/booking.confirmed"]) {
      const response = await get(path);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(await response.text()).toBe(indexHtml);
    }
  });

  test("hashed assets are served with their type and cached for a year", async () => {
    const response = await get("/assets/index-abc123.js");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await response.text()).toBe('console.log("editor fixture");\n');
  });

  test("pages, scripts and JSON go gzipped to a browser that accepts it, and as they are to one that doesn't", async () => {
    const gzip = { headers: { "accept-encoding": "gzip, deflate, br" } };

    for (const [path, text] of [
      ["/sign-in", indexHtml],
      ["/assets/index-abc123.js", 'console.log("editor fixture");\n'],
      ["/healthz", '{"ok":true}'],
    ] as const) {
      const response = await api.fetch(`${BASE_URL}${path}`, gzip);
      expect(response.headers.get("content-encoding")).toBe("gzip");
      expect(response.headers.get("vary")).toBe("Accept-Encoding");
      expect(await unzipped(response)).toBe(text);
      expect((await get(path)).headers.get("content-encoding")).toBeNull();
    }
    // Better Auth's answers, the bundle and the discovery documents are never compressed.
    for (const path of ["/v1/auth/get-session", "/v1/bundle", "/.well-known/x"]) {
      const response = await api.fetch(`${BASE_URL}${path}`, gzip);
      expect(response.headers.get("content-encoding")).toBeNull();
    }
  });

  test("a missing asset is a 404, not index.html", async () => {
    const response = await get("/assets/index-gone99.js");

    expect(response.status).toBe(404);
  });

  test("the API's own paths keep their answers", async () => {
    expect(await (await get("/healthz")).json()).toEqual({ ok: true });
    expect((await get("/openapi.json")).headers.get("content-type")).toMatch(/application\/json/);
    expect((await get("/v1/templates")).status).toBe(401);
    const unknown = ["/v1/no-such-route", "/v1/auth/no-such-route", "/dev/outbox", "/images/x"];
    const served = await Promise.all(
      unknown.map(async (path) => {
        const response = await get(path);
        return { path, status: response.status, editor: (await response.text()) === indexHtml };
      }),
    );
    expect(served).toEqual([
      { path: "/v1/no-such-route", status: 401, editor: false },
      { path: "/v1/auth/no-such-route", status: 404, editor: false },
      { path: "/dev/outbox", status: 404, editor: false },
      { path: "/images/x", status: 404, editor: false },
    ]);
  });

  test("the dashboard can't be framed anywhere, the embedded editor's old page included (docs/adr/0106)", async () => {
    for (const path of ["/", "/w/6f9619ff/theme", "/embed?account=6f9619ff", "/embed/templates"]) {
      const response = await get(path);

      expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(await response.text()).toBe(indexHtml);
    }
  });

  test("a path that climbs out of the editor's directory serves nothing from outside it", async () => {
    const response = await get("/assets/..%2F..%2F..%2Fharness.ts");

    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("Seam 1 harness");
  });
});

test("without a built editor (development, where Vite serves it), other paths are a JSON 404", async () => {
  const api = await createTestApi();
  try {
    const response = await api.fetch(`${BASE_URL}/sign-in`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "not_found", message: "No such route" },
    });
  } finally {
    await api.close();
  }
});
