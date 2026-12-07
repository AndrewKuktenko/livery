import { apiKeyPrefix } from "@livery/contract";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  closeRenderServers,
  createFakeBundleServer,
  hostedServer,
  makeBundle,
  selfHostedServer,
  welcomeBundle,
} from "./harness.ts";

afterEach(closeRenderServers);

const welcome = { template: "welcome", data: { name: "Ada" } };

/** Livery's answer to a revoked or unknown SDK key. */
const refusing = async () =>
  Response.json({ error: { code: "unauthorized", message: "Invalid API key" } }, { status: 401 });

async function error(response: Response) {
  return { status: response.status, ...((await response.json()) as { error: object }) };
}

describe("errors are JSON with a stable code", () => {
  test("unauthorized (401): no key, a key that isn't an SDK key, or a CLI key", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);
    const cliKey = `${apiKeyPrefix({ mode: "live", kind: "developer" }, livery.workspace)}secret`;

    for (const key of [null, "", "not-a-key", cliKey]) {
      expect(await error(await server.render(welcome, key))).toEqual({
        status: 401,
        error: { code: "unauthorized", message: expect.stringContaining("send key") },
      });
    }
    const basic = await server.fetch("/v1/render", {
      method: "POST",
      headers: { authorization: `Basic ${livery.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(welcome),
    });
    expect(basic.status).toBe(401);
    expect(livery.requests).toEqual([]);
  });

  test("unauthorized (401): a key Livery refuses", async () => {
    const server = hostedServer(createFakeBundleServer(), { fetch: refusing });

    expect(await error(await server.render(welcome))).toEqual({
      status: 401,
      error: { code: "unauthorized", message: expect.stringContaining("Livery refused") },
    });
  });

  test("unauthorized (401): a key revoked after it rendered, from Livery's next answer on", async () => {
    vi.useFakeTimers();
    try {
      const livery = createFakeBundleServer();
      livery.publish(welcomeBundle(1));
      let revoked = false;
      const server = hostedServer(livery, {
        fetch: (input, init) => (revoked ? refusing() : livery.fetch(input, init)),
      });
      expect((await server.render(welcome)).status).toBe(200);

      revoked = true;
      await vi.advanceTimersByTimeAsync(70_000);

      // The SDK still holds the bundle, but the server no longer renders with the key.
      expect(await error(await server.render(welcome))).toMatchObject({
        status: 401,
        error: { code: "unauthorized" },
      });
      // The refused key's SDK is dropped; a while later Livery is asked again.
      revoked = false;
      server.advance(5 * 60_000);
      expect((await server.render(welcome)).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  test("unauthorized (401): a self-hosted server only renders with its own SDK key", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = selfHostedServer(livery);
    const other = createFakeBundleServer();

    expect((await server.render(welcome)).status).toBe(200);
    expect(await error(await server.render(welcome, other.apiKey))).toMatchObject({
      status: 401,
      error: { code: "unauthorized" },
    });
  });

  test("workspace_required (400): an Account send key that names no Workspace", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    expect(await error(await server.render(welcome, livery.accountKey))).toEqual({
      status: 400,
      error: { code: "workspace_required", message: expect.stringContaining("`workspace`") },
    });
  });

  test("workspace_mismatch (403): a Workspace's own key naming another Workspace", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    expect(await error(await server.render({ ...welcome, workspace: livery.otherSlug }))).toEqual({
      status: 403,
      error: { code: "workspace_mismatch", message: expect.stringContaining("another Workspace") },
    });
    // The key itself still works for its own Workspace.
    expect((await server.render(welcome)).status).toBe(200);
  });

  test("unauthorized (401): an Account send key naming a Workspace its Account doesn't have", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    expect(
      await error(await server.render({ ...welcome, workspace: "nowhere" }, livery.accountKey)),
    ).toEqual({
      status: 401,
      error: { code: "unauthorized", message: expect.stringContaining('"nowhere"') },
    });
  });

  test("invalid_data (400): a body that isn't a render request names the field", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    for (const [body, field] of [
      [{ data: {} }, "template"],
      [{ template: "welcome" }, "data"],
      [{ template: "welcome", data: [] }, "data"],
      [{ template: "welcome", data: {}, timeZone: "Mars/Olympus" }, "timeZone"],
      [{ template: "welcome", data: {}, strict: "yes" }, "strict"],
    ] as const) {
      expect(await error(await server.render(body))).toEqual({
        status: 400,
        error: { code: "invalid_data", message: expect.stringContaining(field) },
      });
    }
    const notJson = await server.fetch("/v1/render", {
      method: "POST",
      headers: { authorization: `Bearer ${livery.apiKey}`, "content-type": "application/json" },
      body: "{ not json",
    });
    expect(await error(notJson)).toMatchObject({ status: 400, error: { code: "invalid_data" } });
  });

  test("template_not_found (404): the published Version has no such Template", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(3));
    const server = hostedServer(livery);

    expect(await error(await server.render({ template: "nope", data: {} }))).toEqual({
      status: 404,
      error: {
        code: "template_not_found",
        message: 'Template "nope" is not in published Version 3. Push it and publish first.',
      },
    });
  });

  test("no_bundle (503): nothing published yet, or Livery unreachable with nothing loaded", async () => {
    const empty = createFakeBundleServer();
    const offline = createFakeBundleServer();
    offline.publish(welcomeBundle(1));
    offline.goOffline();

    for (const livery of [empty, offline]) {
      expect(await error(await hostedServer(livery).render(welcome))).toEqual({
        status: 503,
        error: { code: "no_bundle", message: expect.stringContaining("No usable Livery bundle") },
      });
    }
  });

  test("render_failed (422): even the Workspace's email fails to render", async () => {
    const livery = createFakeBundleServer();
    livery.publish(
      makeBundle(1, { broken: { subject: "Hi", html: "{{ name | no_such_filter }}" } }),
    );
    const server = hostedServer(livery);

    expect(await error(await server.render({ template: "broken", data: {} }))).toEqual({
      status: 422,
      error: { code: "render_failed", message: expect.stringContaining("no_such_filter") },
    });
  });

  test("payload_too_large (413): a body over the limit is refused before it's parsed", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { maxBodyBytes: 1024 });

    const response = await server.render({ ...welcome, data: { note: "x".repeat(2000) } });

    expect(await error(response)).toMatchObject({
      status: 413,
      error: { code: "payload_too_large" },
    });
    expect((await server.render(welcome)).status).toBe(200);
  });

  test("not_found (404): any other route", async () => {
    const server = hostedServer(createFakeBundleServer());

    expect(await error(await server.fetch("/v1/bundle"))).toMatchObject({
      status: 404,
      error: { code: "not_found" },
    });
  });
});
