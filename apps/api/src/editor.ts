/**
 * Serves the built editor (`apps/editor/dist`) on the API's origin, as production does
 * (docs/adr/0029): the session cookie stays first-party and sign-in needs no CORS.
 *
 * `/assets/*` are Vite's content-hashed files, cached for a year. Any other GET outside the
 * API's own paths gets index.html, never cached, and the editor's router takes it from there.
 * No page can be framed (docs/adr/0106). Each page carries the editor's telemetry settings, if
 * any (docs/adr/0112).
 */
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { EditorTelemetry } from "@livery/contract";
import type { App } from "./context.ts";
import { withEditorTelemetry } from "./editor-telemetry.ts";

/** Paths the API answers itself; the editor never shadows them, even with a 404. */
const API_PATHS = ["/v1", "/healthz", "/openapi.json", "/dev", "/images", "/.well-known", "/mcp"];

const HASHED_ASSETS = "/assets/";

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

const NOT_FRAMED = "frame-ancestors 'none'";

async function send(
  file: string,
  cacheControl: string,
  csp?: string,
  telemetry?: EditorTelemetry,
): Promise<Response> {
  const body = await readFile(file);
  return new Response(telemetry ? withEditorTelemetry(body.toString("utf8"), telemetry) : body, {
    headers: {
      "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      ...(csp === undefined ? {} : { "content-security-policy": csp }),
    },
  });
}

/**
 * `telemetry`, when set, goes into every page (editor-telemetry.ts, docs/adr/0112): where the
 * editor reports errors and product events, as which environment.
 */
export function serveEditor(app: App, dir: string, telemetry?: EditorTelemetry): void {
  const root = resolve(dir);

  /** The file under `root` that `path` names, or undefined if there is none or it climbs out. */
  async function fileAt(path: string): Promise<string | undefined> {
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return undefined;
    }
    const file = resolve(root, `.${decoded}`);
    if (decoded.includes("\0") || !file.startsWith(root + sep)) return undefined;
    const found = await stat(file).catch(() => undefined);
    return found?.isFile() ? file : undefined;
  }

  app.get("*", async (c, next) => {
    const { path } = c.req;
    if (API_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) {
      return next();
    }
    if (path.startsWith(HASHED_ASSETS)) {
      const file = await fileAt(path);
      return file ? send(file, "public, max-age=31536000, immutable") : next();
    }
    const file = path === "/" ? undefined : await fileAt(path);
    if (file && extname(file) !== ".html") return send(file, "no-cache");
    return send(file ?? resolve(root, "index.html"), "no-cache", NOT_FRAMED, telemetry);
  });
}
