/**
 * `pnpm smoke:staging`'s Render server step (scripts/staging/render-server-check.ts), against a
 * hosted Render server in memory polling Seam 2's fake bundle server.
 */
import { afterEach, describe, expect, test } from "vitest";
import { createRenderServer, type RenderServer } from "../../apps/render-server/src/index.ts";
import {
  createFakeBundleServer,
  makeBundle,
  type FakeBundleServer,
} from "../../packages/sdk/test/fake-bundle-server.ts";
import { checkRenderServer } from "../staging/render-server-check.ts";

const RENDER_URL = "https://livery-staging.fly.dev:8788";
const servers: RenderServer[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.close()));

/** A hosted Render server, reached as RENDER_URL, rendering what `livery` publishes. */
function hostedRenderServer(livery: FakeBundleServer): typeof fetch {
  const server = createRenderServer({
    mode: "hosted",
    apiUrl: livery.baseUrl,
    publicKeys: livery.publicKeys,
    fetch: livery.fetch,
    log: () => {},
  });
  servers.push(server);
  return async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== RENDER_URL) throw new TypeError("fetch failed");
    return server.fetch(request);
  };
}

function publishWelcome(livery: FakeBundleServer, version: number, subject: string): void {
  livery.publish(makeBundle(version, { "guest.welcome": { subject, html: "<p>Hi</p>" } }));
}

const request = { template: "guest.welcome", data: { firstName: "Ada" } };

describe("the smoke test's Render server check", () => {
  test("passes when the server renders the Version just published, with its subject", async () => {
    const livery = createFakeBundleServer();
    publishWelcome(livery, 3, "Welcome, {{ firstName }} (smoke 1)");

    const rendered = await checkRenderServer(
      { renderUrl: RENDER_URL, sdkKey: livery.apiKey, fetch: hostedRenderServer(livery) },
      { request, subject: "Welcome, Ada (smoke 1)", version: 3 },
    );

    expect(rendered).toEqual({ subject: "Welcome, Ada (smoke 1)", version: 3 });
  });

  test("fails with the server's error code and message when it refuses", async () => {
    const livery = createFakeBundleServer();
    publishWelcome(livery, 1, "Welcome");

    const check = checkRenderServer(
      { renderUrl: RENDER_URL, sdkKey: livery.apiKey, fetch: hostedRenderServer(livery) },
      { request: { ...request, template: "guest.goodbye" }, subject: "Welcome", version: 1 },
    );

    await expect(check).rejects.toThrow(
      /^POST https:\/\/livery-staging\.fly\.dev:8788\/v1\/render: 404 template_not_found: /,
    );
  });

  test("fails when the server renders another Version than the one published", async () => {
    const livery = createFakeBundleServer();
    publishWelcome(livery, 1, "Welcome");

    const check = checkRenderServer(
      { renderUrl: RENDER_URL, sdkKey: livery.apiKey, fetch: hostedRenderServer(livery) },
      { request, subject: "Welcome (smoke 2)", version: 2 },
    );

    await expect(check).rejects.toThrow(
      'rendered Version 1, "Welcome"; expected Version 2, "Welcome (smoke 2)"',
    );
  });

  test("fails when nothing answers at the Render server's URL", async () => {
    const livery = createFakeBundleServer();

    const check = checkRenderServer(
      {
        renderUrl: "https://elsewhere.example:8788",
        sdkKey: livery.apiKey,
        fetch: hostedRenderServer(livery),
      },
      { request, subject: "Welcome", version: 1 },
    );

    await expect(check).rejects.toThrow("GET https://elsewhere.example:8788/healthz: fetch failed");
  });
});
