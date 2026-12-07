import type { LiveOptions, Livery, LiveryOptions } from "liverymail";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
  type FakeBundleServer,
} from "./fake-bundle-server.ts";

/** Longer than the SDK's alert batching window. */
const ONE_BATCH = 15_000;

/** A recipient payload whose values must never leave the process. */
const data = { name: "Ada Lovelace", email: "ada@example.com", reference: "B-1042" };

/** `welcome` renders; `broken` fails at parse (an unknown filter). */
function bundleWithBroken() {
  return makeBundle(5, {
    welcome: { subject: "Hi {{ name }}", html: "<p>{{ email }}</p>" },
    broken: { subject: "Hi", html: "<p>{{ name | no_such_filter }}</p>" },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  closeStartedLiveries();
  vi.useRealTimers();
});

function start(server: FakeBundleServer, overrides: Partial<LiveOptions> = {}): Livery {
  return startLivery(sdkOptions(server, overrides));
}

function alertPosts(server: FakeBundleServer): Request[] {
  return server.requests.filter((r) => new URL(r.url).pathname === "/v1/alerts");
}

describe("alerts", () => {
  test("failed renders are batched into one background post, counted, with no payload data", async () => {
    const server = createFakeBundleServer();
    server.publish(bundleWithBroken());
    const livery = start(server);

    for (let i = 0; i < 3; i++) {
      await expect(livery.render({ template: "broken", data })).rejects.toThrow(/no_such_filter/);
    }
    await expect(livery.render({ template: "missing", data })).rejects.toThrow(/missing/);
    await livery.render({ template: "welcome", data });
    expect(alertPosts(server)).toEqual([]);

    await vi.advanceTimersByTimeAsync(ONE_BATCH);

    expect(server.alertBatches).toEqual([
      [
        { template: "broken", version: 5, errorClass: "ParseError", count: 3 },
        {
          template: "missing",
          version: 5,
          errorClass: "MissingEntryError",
          count: 1,
        },
      ],
    ]);
    const [post] = alertPosts(server);
    expect(post!.headers.get("authorization")).toBe(`Bearer ${server.apiKey}`);
    const body = await post!.text();
    for (const value of Object.values(data)) expect(body).not.toContain(value);
    expect(body).not.toMatch(/Ada|example\.com|no_such_filter/);
  });

  test("a send() with no usable bundle is reported with no Version", async () => {
    const server = createFakeBundleServer(); // nothing published
    const livery = start(server);

    await livery.send({ template: "welcome", data, to: "ada@example.com" });
    await vi.advanceTimersByTimeAsync(ONE_BATCH);

    expect(server.alertBatches).toEqual([
      [
        {
          template: "welcome",
          version: null,
          errorClass: "NoBundleError",
          count: 1,
        },
      ],
    ]);
  });

  test("a failed post is dropped silently: no retry, no onError, and rendering carries on", async () => {
    const server = createFakeBundleServer();
    server.publish(bundleWithBroken());
    const onError = vi.fn<NonNullable<LiveryOptions["onError"]>>();
    const livery = start(server, { onError });
    server.failAlerts(true);

    await livery.send({ template: "broken", data, to: "ada@example.com" });
    await vi.advanceTimersByTimeAsync(ONE_BATCH);
    expect(alertPosts(server)).toHaveLength(1);

    server.failAlerts(false);
    await vi.advanceTimersByTimeAsync(3 * ONE_BATCH);
    expect(alertPosts(server)).toHaveLength(1);
    expect(server.alertBatches).toEqual([]);
    // Only the send's own render failure, never the failed post.
    expect(onError.mock.calls.map(([, event]) => event.type)).toEqual(["render"]);
    expect((await livery.render({ template: "welcome", data })).subject).toBe("Hi Ada Lovelace");
  });

  test("close() posts what's pending at once", async () => {
    const server = createFakeBundleServer();
    server.publish(bundleWithBroken());
    const livery = start(server);
    await expect(livery.render({ template: "broken", data })).rejects.toThrow(/no_such_filter/);

    livery.close();
    await vi.advanceTimersByTimeAsync(0);

    expect(server.alertBatches).toHaveLength(1);
  });

  test("nothing is posted when nothing went wrong", async () => {
    const server = createFakeBundleServer();
    server.publish(bundleWithBroken());
    const livery = start(server);

    await livery.render({ template: "welcome", data });
    await vi.advanceTimersByTimeAsync(5 * ONE_BATCH);
    livery.close();
    await vi.advanceTimersByTimeAsync(0);

    expect(alertPosts(server)).toEqual([]);
  });
});
