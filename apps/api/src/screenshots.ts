/**
 * Preview screenshots: a PNG of an email's HTML as Chromium renders it, so an agent can check
 * visually what it built (spec #1 story 65). The app takes a `ScreenshotRenderer` as a dependency
 * (`AppDeps.screenshots`): tests inject a fake, and main.ts uses `playwrightScreenshots()`.
 *
 * Optional by design: the API boots and previews without a browser. `playwrightScreenshots()`
 * loads Playwright and launches Chromium on the first screenshot, and when either is missing the
 * preview says `screenshot_unavailable` instead. Production needs Chromium in the image
 * (apps/api/Dockerfile, docs/runbook.md).
 */
import type { Browser, Route } from "playwright-core";
import { fetchPublic } from "./public-fetch.ts";
import { sniffImageType } from "./routes/images.ts";
import type { ImageHost } from "./storage/image-store.ts";

export interface ScreenshotRenderer {
  /**
   * A PNG of the page `html` renders, `width` CSS pixels wide and at most `MAX_HEIGHT` tall.
   * Images Livery hosts (`images`) are read from the store, not fetched (`ownImageKey`).
   */
  capture(html: string, options: { width: number; images?: ImageHost }): Promise<Uint8Array>;
  close?(): Promise<void>;
}

/**
 * The store key of an image Livery hosts at `url`, or undefined for any other address. The
 * screenshot reads these from the store, so a preview shows the Workspace's own uploads even
 * where they aren't public https (the development API serves them from localhost, which
 * `fetchPublic` refuses) and without fetching its own files over the network.
 */
export function ownImageKey(url: string, hostedAt: string): string | undefined {
  if (!url.startsWith(`${hostedAt}/`)) return undefined;
  const key = url.slice(hostedAt.length + 1).split(/[?#]/)[0] ?? "";
  // Exactly `imageObjectKey`'s shape: a Workspace's id, then the content's sha256.
  return /^[\w-]+\/[0-9a-f]{64}\.(?:png|jpg|gif)$/.test(key) ? key : undefined;
}

/** No browser to render with: not installed, it can't start here, or it is too busy. */
export class ScreenshotUnavailableError extends Error {}

/** Viewport widths per `ScreenshotSize`: the editor's mobile width, and room around 600 px emails. */
export const SCREENSHOT_WIDTHS = { desktop: 800, mobile: 375 } as const;

const CAPTURE_TIMEOUT_MS = 15_000;
/** Tall emails are cut here, so one preview can't make a giant image. */
const MAX_HEIGHT = 10_000;
const MAX_CONCURRENT = 2;
/** Screenshots waiting for a turn; more than this answer `screenshot_unavailable`. */
const MAX_WAITING = 20;
/** The largest image, font or stylesheet a screenshot loads. */
const MAX_RESOURCE_BYTES = 5_000_000;

/**
 * Whether the page may ask for `url` at all: only https images, fonts and stylesheets. Never a
 * document, so iframes, meta refreshes and links can't navigate anywhere. Where the host
 * resolves is checked when the resource is fetched (`fetchPublic`).
 */
export function mayLoad(url: string, resourceType: string): boolean {
  if (!["image", "font", "stylesheet"].includes(resourceType)) return false;
  return URL.canParse(url) && new URL(url).protocol === "https:";
}

/**
 * Fetches one resource for the page from Node, never from Chromium, through `fetchPublic`: public
 * addresses only, IP literals and DNS rebinding included. Redirects go back to Chromium.
 */
async function fetchResource(url: string): Promise<Fetched> {
  const response = await fetchPublic(url, {
    redirect: "manual",
    timeoutMs: CAPTURE_TIMEOUT_MS,
    maxBytes: MAX_RESOURCE_BYTES,
  });
  const headers: Record<string, string> = {};
  for (const name of ["content-type", "location"]) {
    const value = response.headers[name];
    if (value !== undefined) headers[name] = value;
  }
  return { status: response.status, headers, body: Buffer.from(response.body) };
}

interface Fetched {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/**
 * Every request the page makes: an image Livery hosts comes from `images`; anything else is
 * refused unless `mayLoad` allows it, and then fetched by Node through `fetchPublic`. A redirect
 * goes back to Chromium, which asks again, so it is checked the same way.
 */
async function guard(route: Route, images: ImageHost | undefined): Promise<void> {
  const request = route.request();
  const own = images && ownImageKey(request.url(), images.hostedAt);
  if (own !== undefined && request.resourceType() === "image") {
    const bytes = await images!.read(own).catch(() => undefined);
    const type = bytes && sniffImageType(bytes);
    if (!bytes || !type) return route.abort("blockedbyclient");
    return route.fulfill({
      status: 200,
      headers: { "content-type": type },
      body: Buffer.from(bytes),
    });
  }
  if (!mayLoad(request.url(), request.resourceType())) {
    return route.abort("blockedbyclient");
  }
  let fetched: Fetched;
  try {
    fetched = await fetchResource(request.url());
  } catch {
    return route.abort("blockedbyclient");
  }
  return route.fulfill(fetched);
}

/** Loads Playwright and starts Chromium; either missing means no screenshots, not an error. */
async function launch(): Promise<Browser> {
  let chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch (error) {
    throw new ScreenshotUnavailableError(`Playwright isn't installed: ${(error as Error).message}`);
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    throw new ScreenshotUnavailableError(
      `Chromium can't start: ${(error as Error).message.split("\n")[0] ?? ""}`,
    );
  }
}

/** Renders with headless Chromium through Playwright, launched on first use and reused. */
export function playwrightScreenshots(): ScreenshotRenderer {
  let browser: Promise<Browser> | undefined;
  let running = 0;
  const waiting: (() => void)[] = [];

  function connected(): Promise<Browser> {
    browser ??= launch().then(
      (started) => {
        started.on("disconnected", () => (browser = undefined));
        return started;
      },
      (error: unknown) => {
        browser = undefined;
        throw error;
      },
    );
    return browser;
  }

  /** Waits for one of `MAX_CONCURRENT` turns; returns the function that gives it back. */
  async function takeTurn(): Promise<() => void> {
    if (running >= MAX_CONCURRENT) {
      if (waiting.length >= MAX_WAITING) {
        throw new ScreenshotUnavailableError("Too many screenshots at once; try again shortly");
      }
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    running += 1;
    return () => {
      running -= 1;
      waiting.shift()?.();
    };
  }

  return {
    async capture(html, { width, images }) {
      const giveBack = await takeTurn();
      try {
        const context = await (
          await connected()
        ).newContext({
          viewport: { width, height: 600 },
          deviceScaleFactor: 1,
          javaScriptEnabled: false,
          serviceWorkers: "block",
        });
        try {
          await context.route("**/*", (route) => guard(route, images));
          const page = await context.newPage();
          page.setDefaultTimeout(CAPTURE_TIMEOUT_MS);
          await page.setContent(html, { waitUntil: "load" });
          const height = Number(await page.evaluate("document.documentElement.scrollHeight"));
          // A viewport-sized screenshot, so a wide element can't widen the image either.
          await page.setViewportSize({ width, height: Math.max(1, Math.min(height, MAX_HEIGHT)) });
          return await page.screenshot({ type: "png" });
        } finally {
          await context.close();
        }
      } finally {
        giveBack();
      }
    },
    async close() {
      const started = await browser?.catch(() => undefined);
      browser = undefined;
      await started?.close();
    },
  };
}
