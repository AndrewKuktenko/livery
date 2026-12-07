import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type HtmlTagDescriptor, type Plugin } from "vite";

/**
 * The editor is served from the same origin as the API: in development, Vite proxies the API's
 * paths to it, so the session cookie is first-party and no CORS is needed. LIVERY_API_URL points the
 * proxy at an API other than `pnpm dev`'s (the Playwright smoke test uses its own).
 */
const api = process.env.LIVERY_API_URL ?? "http://localhost:8787";

/**
 * What the API answers itself: `/v1` (Better Auth's OAuth endpoints included, under
 * `/v1/auth`), the remote MCP server and the OAuth discovery documents at the origin's root
 * (apps/api/src/auth/better-auth.ts). The editor never shadows them, as in production.
 */
const apiProxy = Object.fromEntries(
  ["/v1", "/mcp", "/.well-known"].map((path) => [path, { target: api, changeOrigin: true }]),
);

const ZOD_LOCALES = "\0zod-locales-english";

/**
 * Zod exports every language's error messages as `z.locales`, and the contract uses `z` whole, so
 * the build would carry them all (160 kB). The editor's messages are English: in the build,
 * `z.locales` holds `en` alone, which is also the one Zod uses unless told otherwise.
 */
function zodEnglishOnly(): Plugin {
  const english = new Map<string, string>();
  return {
    name: "livery:zod-english-only",
    apply: "build",
    enforce: "pre",
    resolveId(source, importer) {
      if (source !== "../locales/index.js" || !importer) return undefined;
      const from = importer.split("?")[0]?.replaceAll("\\", "/") ?? "";
      if (!/\/zod\/v4\/(classic|core)\/[^/]+$/.test(from)) return undefined;
      const id = `${ZOD_LOCALES}:${english.size}`;
      english.set(id, resolve(dirname(from), "../locales/en.js"));
      return id;
    },
    load(id) {
      const file = english.get(id);
      return file ? `export { default as en } from ${JSON.stringify(file)};` : undefined;
    },
  };
}

/** The text face (one variable file, every weight) and the titles' serif, which every page uses. */
const TEXT_FONTS =
  /^assets\/(hanken-grotesk-latin-wght-normal|source-serif-4-display)-[^/]+\.woff2$/;

/**
 * The built page asks for its text fonts at once, rather than once the stylesheet that names
 * them has arrived: text then paints in Hanken Grotesk and titles in Source Serif 4, without a swap from the
 * fallback.
 */
function preloadTextFonts(): Plugin {
  return {
    name: "livery:preload-text-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle }): HtmlTagDescriptor[] {
        return Object.keys(bundle ?? {})
          .filter((file) => TEXT_FONTS.test(file))
          .toSorted()
          .map((file) => ({
            tag: "link",
            attrs: {
              rel: "preload",
              as: "font",
              type: "font/woff2",
              href: `/${file}`,
              crossorigin: true,
            },
            injectTo: "head",
          }));
      },
    },
  };
}

export default defineConfig({
  plugins: [zodEnglishOnly(), react(), tailwindcss(), preloadTextFonts()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
});
