import type { App } from "../context.ts";

/**
 * A POST to `path` with an empty body is one without a body, whatever its Content-Type says: some
 * callers send `application/json` on every request, and these routes' bodies are optional.
 */
export function acceptEmptyBody(app: App, path: string): void {
  app.use(path, async (c, next) => {
    if (c.req.method === "POST" && (await c.req.raw.clone().text()).trim() === "") {
      const headers = new Headers(c.req.raw.headers);
      headers.delete("content-type");
      c.req.raw = new Request(c.req.raw.url, { method: "POST", headers });
    }
    await next();
  });
}
