import { randomUUID } from "node:crypto";
import { apiKeyPrefix } from "@livery/contract";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  closeRenderServers,
  createFakeBundleServer,
  hostedServer,
  welcomeBundle,
  type FakeBundleServer,
} from "./harness.ts";

afterEach(() => {
  closeRenderServers();
  vi.useRealTimers();
});

const welcome = { template: "welcome", data: { name: "Ada" } };

/** Which SDK keys fetched the manifest, in order: one per SDK made, and one per poll. */
function manifestFetches(livery: FakeBundleServer): string[] {
  return livery.requests
    .filter((request) => new URL(request.url).pathname === "/v1/bundle")
    .map((request) => request.headers.get("authorization")!.replace(/^Bearer .*_/, ""));
}

function sdkKey(livery: FakeBundleServer, secret: string): string {
  return `${apiKeyPrefix({ mode: "live", kind: "send" }, livery.workspace)}${secret}`;
}

/** A well-formed SDK key for a Workspace nobody created: anyone can invent one. */
function inventedKey(): string {
  return `${apiKeyPrefix({ mode: "live", kind: "send" }, randomUUID())}invented`;
}

/** Livery as the fake serves it, refusing every key but `livery`'s own (401). */
function onlyItsOwnKey(livery: FakeBundleServer): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    if (request.headers.get("authorization") === `Bearer ${livery.apiKey}`) {
      return livery.fetch(request);
    }
    livery.requests.push(request.clone());
    return Response.json(
      { error: { code: "unauthorized", message: "Invalid API key" } },
      { status: 401 },
    );
  };
}

describe("hosted: one SDK per key, in an LRU", () => {
  test("an SDK is made on a key's first request, then reused", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    for (let i = 0; i < 3; i++) await server.render(welcome, sdkKey(livery, "a"));
    await server.render(welcome, sdkKey(livery, "b"));

    expect(manifestFetches(livery)).toEqual(["a", "b"]);
  });

  test("an Account send key gets one SDK per Workspace it names, each reused", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    livery.publish(welcomeBundle(2), { to: livery.otherWorkspace });
    const server = hostedServer(livery);

    for (const workspace of [livery.slug, livery.otherSlug, livery.slug, livery.otherSlug]) {
      await server.render({ ...welcome, workspace }, livery.accountKey);
    }

    const named = livery.requests
      .filter((request) => new URL(request.url).pathname === "/v1/bundle")
      .map((request) => new URL(request.url).searchParams.get("workspace"));
    expect(named).toEqual([livery.slug, livery.otherSlug]);
  });

  test("past maxWorkspaces the least recently used SDK is closed, and made again if it's needed", async () => {
    vi.useFakeTimers();
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { maxWorkspaces: 2 });
    const [a, b, c] = ["a", "b", "c"].map((secret) => sdkKey(livery, secret));

    await server.render(welcome, a);
    await server.render(welcome, b);
    await server.render(welcome, a);
    await server.render(welcome, c); // evicts b, the least recently used
    await server.render(welcome, a);
    expect(manifestFetches(livery)).toEqual(["a", "b", "c"]);

    livery.requests.length = 0;
    await vi.advanceTimersByTimeAsync(70_000);
    // Only the SDKs still in memory poll.
    expect(manifestFetches(livery).toSorted()).toEqual(["a", "c"]);

    livery.requests.length = 0;
    expect((await server.render(welcome, b)).status).toBe(200);
    expect(manifestFetches(livery)).toEqual(["b"]);
  });

  test("a key's strict SDK is its own entry in the same LRU", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { maxWorkspaces: 1 });
    const [a, b] = ["a", "b"].map((secret) => sdkKey(livery, secret));

    await server.render(welcome, a);
    await server.render({ ...welcome, strict: true }, a);
    await server.render(welcome, b);
    await server.render(welcome, a);

    // Strict mode is its own SDK, so each switch made another.
    expect(manifestFetches(livery)).toEqual(["a", "a", "b", "a"]);
  });

  test("close() stops every SDK's polling", async () => {
    vi.useFakeTimers();
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);
    await server.render(welcome, sdkKey(livery, "a"));
    await server.render(welcome, sdkKey(livery, "b"));
    livery.requests.length = 0;

    server.close();
    await vi.advanceTimersByTimeAsync(3 * 70_000);

    expect(livery.requests).toEqual([]);
  });
});

describe("hosted: a token bucket per Workspace", () => {
  test("past the burst a key gets rate_limited (429) with Retry-After, and tokens refill over time", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { rateLimit: { perSecond: 2, burst: 3 } });
    const key = sdkKey(livery, "busy");
    const statuses = async (count: number) => {
      const result: number[] = [];
      for (let i = 0; i < count; i++) result.push((await server.render(welcome, key)).status);
      return result;
    };

    expect(await statuses(3)).toEqual([200, 200, 200]);
    const limited = await server.render(welcome, key);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("1");
    expect(await limited.json()).toEqual({
      error: { code: "rate_limited", message: expect.stringContaining("2 requests a second") },
    });

    server.advance(500); // one token back
    expect(await statuses(2)).toEqual([200, 429]);
    server.advance(10_000); // never more than the burst
    expect(await statuses(4)).toEqual([200, 200, 200, 429]);
  });

  test("one Workspace's limit never slows another's", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const other = createFakeBundleServer();
    other.publish(welcomeBundle(1));
    const server = hostedServer(livery, {
      rateLimit: { perSecond: 1, burst: 1 },
      fetch: (input, init) => {
        const request = new Request(input, init);
        const own = request.headers.get("authorization") === `Bearer ${livery.apiKey}`;
        return (own ? livery : other).fetch(request);
      },
    });

    expect((await server.render(welcome, livery.apiKey)).status).toBe(200);
    expect((await server.render(welcome, livery.apiKey)).status).toBe(429);
    expect((await server.render(welcome, other.apiKey)).status).not.toBe(429);
  });

  test("the bucket is the Workspace's: a fresh key for the same Workspace shares it", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { rateLimit: { perSecond: 1, burst: 2 } });

    expect((await server.render(welcome, sdkKey(livery, "a"))).status).toBe(200);
    expect((await server.render(welcome, sdkKey(livery, "b"))).status).toBe(200);
    expect((await server.render(welcome, sdkKey(livery, "c"))).status).toBe(429);
  });

  test("an Account key's bucket is its Account's: every Workspace it names shares it", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    livery.publish(welcomeBundle(1), { to: livery.otherWorkspace });
    const server = hostedServer(livery, { rateLimit: { perSecond: 1, burst: 2 } });
    const render = (workspace: string) =>
      server.render({ ...welcome, workspace }, livery.accountKey);

    expect((await render(livery.slug)).status).toBe(200);
    expect((await render(livery.otherSlug)).status).toBe(200);
    expect((await render(livery.slug)).status).toBe(429);
    // A Workspace's own key has its Workspace's bucket, apart from its Account's.
    expect((await server.render(welcome, livery.apiKey)).status).toBe(200);
  });

  test("a clock that steps back neither empties a bucket nor inflates Retry-After", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { rateLimit: { perSecond: 1, burst: 1 } });
    expect((await server.render(welcome)).status).toBe(200);

    server.advance(-3_600_000);
    const limited = await server.render(welcome);

    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("1");
    server.advance(1000);
    expect((await server.render(welcome)).status).toBe(200);
  });

  test("a rate-limited request never reaches Livery or the body parser", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { rateLimit: { perSecond: 1, burst: 1 } });
    const key = sdkKey(livery, "a");
    await server.render(welcome, key);
    const requests = livery.requests.length;

    const response = await server.fetch("/v1/render", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: "{ not json",
    });

    expect(response.status).toBe(429);
    expect(livery.requests).toHaveLength(requests);
  });
});

describe("hosted: keys Livery hasn't accepted cost little", () => {
  test("a key over 256 characters is refused before an SDK is made", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery);

    const response = await server.render(welcome, sdkKey(livery, "x".repeat(300)));

    expect(response.status).toBe(401);
    expect(livery.requests).toEqual([]);
  });

  test("a key Livery refuses is dropped: it stops polling, and answers 401 without asking again for a while", async () => {
    vi.useFakeTimers();
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { fetch: onlyItsOwnKey(livery) });
    const invented = inventedKey();

    expect((await server.render(welcome, invented)).status).toBe(401);
    expect(manifestFetches(livery)).toHaveLength(1);

    livery.requests.length = 0;
    await vi.advanceTimersByTimeAsync(3 * 70_000);
    expect((await server.render(welcome, invented)).status).toBe(401);
    // No poll, and no new SDK for the second request.
    expect(livery.requests).toEqual([]);

    // Later on, Livery is asked again (the key may have been restored since).
    server.advance(5 * 60_000);
    expect((await server.render(welcome, invented)).status).toBe(401);
    expect(manifestFetches(livery)).toHaveLength(1);
  });

  test("invented keys never evict a Workspace Livery accepted", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, { maxWorkspaces: 1, fetch: onlyItsOwnKey(livery) });
    expect((await server.render(welcome)).status).toBe(200);

    for (let i = 0; i < 5; i++) {
      expect((await server.render(welcome, inventedKey())).status).toBe(401);
    }
    livery.requests.length = 0;

    expect((await server.render(welcome)).status).toBe(200);
    expect(manifestFetches(livery)).toEqual([]);
  });

  test("new SDKs are rate-limited across every key, so a flood of fresh keys gets rate_limited", async () => {
    const livery = createFakeBundleServer();
    livery.publish(welcomeBundle(1));
    const server = hostedServer(livery, {
      fetch: onlyItsOwnKey(livery),
      newKeyRateLimit: { perSecond: 1, burst: 3 },
    });
    expect((await server.render(welcome)).status).toBe(200);

    const statuses: number[] = [];
    for (let i = 0; i < 2; i++) {
      statuses.push((await server.render(welcome, inventedKey())).status);
    }
    const limited = await server.render(welcome, inventedKey());

    expect(statuses).toEqual([401, 401]);
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      error: { code: "rate_limited", message: expect.stringContaining("new send keys") },
    });
    // A key already in memory is never held up by others' new keys.
    expect((await server.render(welcome)).status).toBe(200);
    server.advance(1000);
    expect((await server.render(welcome, inventedKey())).status).toBe(401);
  });
});
