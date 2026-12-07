import {
  getBundleFile,
  getBundleManifest,
  type Bundle,
  type BundleManifest,
} from "@livery/contract";
import { errorBody, type App, type AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { latestVersion } from "../publish.ts";

/** What the SDK polls. The ETag is the bundle's content hash, so 304 means "nothing new". */
export function registerBundleRoutes(app: App, { db, bundles }: AppDeps): void {
  app.openapi(getBundleManifest, async (c) => {
    const workspaceId = c.get("workspaceId");
    const latest = await withWorkspace(db, workspaceId, (tx) => latestVersion(tx, workspaceId));
    if (!latest) return c.json(errorBody("not_found", "Nothing has been published yet"), 404);

    const etag = `"${latest.bundleSha256}"`;
    c.header("ETag", etag);
    c.header("Cache-Control", "no-cache");
    if (c.req.valid("header")["if-none-match"] === etag) return c.body(null, 304);

    // Served exactly as signed at publish; this route never signs anything itself.
    const manifest = await bundles.getManifest(workspaceId, latest);
    if (manifest === undefined) throw new Error(`Version ${latest.number} has no signed manifest`);
    return c.json(JSON.parse(manifest) as BundleManifest, 200);
  });

  app.openapi(getBundleFile, async (c) => {
    const { sha256 } = c.req.valid("param");
    const body = await bundles.get(c.get("workspaceId"), sha256);
    if (body === undefined) return c.json(errorBody("not_found", "No such bundle"), 404);
    c.header("Cache-Control", "private, max-age=31536000, immutable");
    // Re-serializing JSON.stringify output reproduces the stored bytes, so the SDK's SHA-256
    // check passes. Keep it that way if this ever streams from R2 instead.
    return c.json(JSON.parse(body) as Bundle, 200);
  });
}
