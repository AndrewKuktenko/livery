import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  closeRenderServers,
  createFakeBundleServer,
  hostedServer,
  selfHostedServer,
  tempCacheDir,
  welcomeBundle,
} from "./harness.ts";

afterEach(() => {
  closeRenderServers();
  vi.unstubAllEnvs();
});

const welcome = { template: "welcome", data: { name: "Ada" } };

async function readiness(server: { fetch(path: string): Promise<Response> }) {
  const response = await server.fetch("/readyz");
  return { status: response.status, body: await response.json() };
}

/** Waits for the SDK's first poll, which starts with the server and needs no request. */
const firstPoll = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("self-hosted", () => {
  test("/readyz is 503 until a bundle is loaded, then 200 with its Version", async () => {
    const livery = createFakeBundleServer();
    const server = selfHostedServer(livery);
    await firstPoll();
    expect(await readiness(server)).toEqual({
      status: 503,
      body: { ready: false, version: null },
    });

    livery.publish(welcomeBundle(2));
    const later = selfHostedServer(livery);
    await firstPoll();

    expect(await readiness(later)).toEqual({ status: 200, body: { ready: true, version: 2 } });
  });

  test("with an Account send key, LIVERY_WORKSPACE is the Workspace it's ready for and renders by default", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    livery.publish(welcomeBundle(4), { to: livery.otherWorkspace });
    const server = selfHostedServer(livery, {
      sdkKey: livery.accountKey,
      workspace: livery.otherSlug,
    });
    await firstPoll();

    expect(await readiness(server)).toEqual({ status: 200, body: { ready: true, version: 4 } });
    const own = await server.render(welcome, livery.accountKey);
    expect(await own.json()).toMatchObject({ version: 4 });
    const other = await server.render({ ...welcome, workspace: livery.slug }, livery.accountKey);
    expect(await other.json()).toMatchObject({ version: 1 });
  });

  test("after a restart while Livery is down, it's ready at once and renders from the disk cache", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(3));
    const cacheDir = tempCacheDir();
    const before = selfHostedServer(livery, { cacheDir });
    expect((await before.render(welcome)).status).toBe(200);
    before.close();

    livery.goOffline();
    const after = selfHostedServer(livery, { cacheDir });

    expect(await readiness(after)).toEqual({ status: 200, body: { ready: true, version: 3 } });
    const response = await after.render(welcome);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ subject: "Welcome (v3)", version: 3 });
    expect((await after.render({ ...welcome, strict: true })).status).toBe(200);
  });

  test("without a disk cache, a restart while Livery is down is no_bundle until it's back", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    livery.goOffline();
    const server = selfHostedServer(livery, { cacheDir: false });

    expect((await readiness(server)).status).toBe(503);
    expect((await server.render(welcome)).status).toBe(503);
  });

  test("/readyz is 503 once Livery refuses the key, though a bundle is loaded", async () => {
    vi.useFakeTimers();
    try {
      const livery = createFakeBundleServer();
      livery.publish(welcomeBundle(4));
      let revoked = false;
      const server = selfHostedServer(livery, {
        fetch: async (input, init) =>
          revoked
            ? Response.json(
                { error: { code: "unauthorized", message: "Invalid API key" } },
                { status: 401 },
              )
            : livery.fetch(input, init),
      });
      await vi.advanceTimersByTimeAsync(10);
      expect(await readiness(server)).toEqual({ status: 200, body: { ready: true, version: 4 } });

      revoked = true;
      await vi.advanceTimersByTimeAsync(70_000);

      expect(await readiness(server)).toEqual({ status: 503, body: { ready: false, version: 4 } });
    } finally {
      vi.useRealTimers();
    }
  });

  test("has no rate limit: the one key is the customer's own", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = selfHostedServer(livery);

    const statuses = new Set<number>();
    for (let i = 0; i < 150; i++) statuses.add((await server.render(welcome)).status);

    expect([...statuses]).toEqual([200]);
  });
});

describe("hosted", () => {
  test("writes nothing to disk: no cache directory is created", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "render-server-hosted-"));
    // Where the SDK's default disk cache would go.
    vi.stubEnv("TMPDIR", tmp);
    vi.stubEnv("TEMP", tmp);
    vi.stubEnv("TMP", tmp);
    expect(tmpdir()).toBe(tmp);
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    expect((await server.render(welcome)).status).toBe(200);
    expect((await server.render({ ...welcome, strict: true })).status).toBe(200);
    livery.publish(welcomeBundle(2));
    expect((await server.render(welcome)).status).toBe(200);

    expect(readdirSync(tmp)).toEqual([]);
  });

  test("/readyz is always ready: it renders for whichever key calls", async () => {
    const server = hostedServer(createFakeBundleServer());

    expect(await readiness(server)).toEqual({ status: 200, body: { ready: true } });
  });
});
