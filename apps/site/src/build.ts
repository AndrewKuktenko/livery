/**
 * Writes the site to `apps/site/dist`. With `--serve`, also serves it on http://localhost:4321
 * (`LIVERY_SITE_PORT` changes the port), the way a static host does.
 *
 * Usage: node src/build.ts [--serve]
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, normalize } from "node:path";
import { buildSite } from "./site.ts";

const DIST = join(import.meta.dirname, "../dist");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

const files = await buildSite();
rmSync(DIST, { recursive: true, force: true });
for (const [path, content] of files) {
  const target = join(DIST, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}
console.log(`Wrote ${files.size} files to ${DIST}`);

if (process.argv.includes("--serve")) {
  const port = Number(process.env.LIVERY_SITE_PORT ?? 4321);
  createServer((request, response) => {
    // A bad address, or a file gone mid-rebuild, is an answer, not a crash.
    try {
      const path = normalize(
        decodeURIComponent(new URL(request.url ?? "/", "http://site").pathname),
      );
      const wanted = join(DIST, path.endsWith("/") ? `${path}index.html` : path);
      const file = isFile(wanted) ? wanted : join(DIST, "404.html");
      const body = readFileSync(file);
      response.writeHead(file === wanted ? 200 : 404, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      });
      response.end(body);
    } catch {
      response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
      response.end("Bad request");
    }
  }).listen(port, () => console.log(`Serving it on http://localhost:${port}`));
}
