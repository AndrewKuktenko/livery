import { preview, runChecks, type Preview, type ScreenshotSize } from "@livery/contract";
import { errorBody, type App, type AppDeps } from "../context.ts";
import { withWorkspace } from "../db/client.ts";
import { readVersion, type Source } from "../versions.ts";
import { checkDrafts, previewDraft, PreviewError } from "../preview.ts";
import { acceptEmptyBody } from "./empty-body.ts";
import { previewRefused } from "./refusals.ts";
import {
  SCREENSHOT_WIDTHS,
  ScreenshotUnavailableError,
  type ScreenshotRenderer,
} from "../screenshots.ts";
import type { ImageHost } from "../storage/image-store.ts";

/**
 * Preview and check runs: read-only renders of the current drafts. The editor, `livery preview`
 * and the MCP server all call these, so every preview goes through the publish path.
 */
export function registerPreviewRoutes(app: App, { db, images, links, screenshots }: AppDeps): void {
  app.openapi(preview, async (c) => {
    const { screenshot, live, version, unfinished, ...request } = c.req.valid("json");
    const workspaceId = c.get("workspaceId");
    try {
      let snapshot: Source | undefined;
      if (live || version !== undefined) {
        const published = await withWorkspace(db, workspaceId, (tx) =>
          readVersion(tx, workspaceId, version),
        );
        if (!published) {
          const missing =
            version === undefined ? "Nothing is published yet" : `No Version ${version}`;
          return c.json(errorBody("not_found", missing), 404);
        }
        snapshot = published.source;
      }
      const rendered = await previewDraft({ db, images }, workspaceId, request, snapshot, {
        problemsReturned: unfinished === true,
      });
      if (!screenshot) return c.json(rendered, 200);
      return c.json(
        { ...rendered, ...(await shoot(screenshots, rendered.html, screenshot, images)) },
        200,
      );
    } catch (error) {
      if (!(error instanceof PreviewError)) throw error;
      return previewRefused(c, error);
    }
  });

  // A run with no body checks every draft, as before it took one.
  acceptEmptyBody(app, "/v1/checks");
  app.openapi(runChecks, async (c) => {
    const { only } = (c.req.header("content-type") ?? "").includes("json")
      ? c.req.valid("json")
      : {};
    return c.json(await checkDrafts({ db, images, links }, c.get("workspaceId"), only), 200);
  });
}

/**
 * The screenshot, or why there is none: a preview never fails over its screenshot. The images
 * Livery hosts come from `images`, so the Workspace's uploads show in it.
 */
export async function shoot(
  renderer: ScreenshotRenderer | undefined,
  html: string,
  size: ScreenshotSize,
  images: ImageHost,
): Promise<Pick<Preview, "screenshot" | "screenshotError">> {
  const width = SCREENSHOT_WIDTHS[size];
  if (!renderer) {
    return {
      screenshotError: {
        code: "screenshot_unavailable",
        message: "This Livery API has no browser to take screenshots with",
      },
    };
  }
  try {
    const png = await renderer.capture(html, { width, images });
    return {
      screenshot: { mimeType: "image/png", width, data: Buffer.from(png).toString("base64") },
    };
  } catch (error) {
    const unavailable = error instanceof ScreenshotUnavailableError;
    if (!unavailable) console.error(error);
    return {
      screenshotError: {
        code: unavailable ? "screenshot_unavailable" : "screenshot_failed",
        message: (error as Error).message,
      },
    };
  }
}
