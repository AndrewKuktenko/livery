import { NoBundleError, type LiveOptions, type Livery } from "liverymail";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  sdkOptions,
  welcomeBundle,
  startLivery,
  type FakeBundleServer,
} from "./fake-bundle-server.ts";

const input = { template: "welcome", data: { name: "Ada" } };
/** Longer than one jittered poll interval (about 60 s), shorter than two. */
const ONE_POLL = 70_000;
/** Longer than the SDK's default request timeout (10 s). */
const ONE_TIMEOUT = 11_000;
/** Longer than the SDK's alert batching window. */
const ONE_BATCH = 15_000;

/** A custom `fetch` that never answers and ignores its abort signal. */
const deaf: typeof fetch = () => new Promise<Response>(() => {});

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

/** Lets fake time run for `ms`, then says how `promise` settled; fails if it hasn't. */
async function settledAfter<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ value?: T; error?: unknown }> {
  let outcome: { value?: T; error?: unknown } | undefined;
  promise.then(
    (value) => (outcome = { value }),
    (error: unknown) => (outcome = { error }),
  );
  await vi.advanceTimersByTimeAsync(ms);
  if (!outcome) throw new Error(`Still pending after ${ms} ms`);
  return outcome;
}

describe("a Livery API that accepts requests but never answers", () => {
  test("on a cold start, send() resolves with a render failure once the request times out", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    server.hang(true);
    const livery = start(server);

    const { value } = await settledAfter(
      livery.send({ ...input, to: "ada@example.com" }),
      ONE_TIMEOUT,
    );

    expect(value).toMatchObject({ ok: false, stage: "render" });
    expect(value?.ok || value?.error).toBeInstanceOf(NoBundleError);
  });

  test("on a cold start, render() rejects with NoBundleError once the request times out", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    server.hang(true);
    const livery = start(server);

    const { error } = await settledAfter(livery.render(input), ONE_TIMEOUT);

    expect(error).toBeInstanceOf(NoBundleError);
  });

  test("the request timeout can be set", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    server.hang(true);
    const livery = start(server, { requestTimeoutMs: 2_000 });

    const { error } = await settledAfter(livery.render(input), 2_500);

    expect(error).toBeInstanceOf(NoBundleError);
  });

  test("a custom fetch that ignores the abort signal still can't block a render", async () => {
    const server = createFakeBundleServer();
    const livery = start(server, { fetch: deaf });

    const { error } = await settledAfter(livery.render(input), ONE_TIMEOUT);

    expect(error).toBeInstanceOf(NoBundleError);
  });

  test("a hung poll doesn't stop polling: once Livery answers again, the next poll loads the bundle", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    server.hang(true);
    const livery = start(server);
    await vi.advanceTimersByTimeAsync(ONE_TIMEOUT);

    server.hang(false);
    await vi.advanceTimersByTimeAsync(ONE_POLL);

    expect((await livery.render(input)).version).toBe(1);
  });

  test("while polls hang, the last good bundle stays in use", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const livery = start(server);
    await livery.render(input);

    server.publish(welcomeBundle(2));
    server.hang(true);
    await vi.advanceTimersByTimeAsync(2 * ONE_POLL);

    const { value } = await settledAfter(livery.render(input), 0);
    expect(value?.version).toBe(1);
  });

  test("a hung alert post is aborted once it times out", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const livery = start(server);
    await livery.render(input);
    await livery.render({ template: "missing", data: {} }).catch(() => {});
    server.hang(true);
    await vi.advanceTimersByTimeAsync(ONE_BATCH);
    const post = server.requests.at(-1)!;
    expect(new URL(post.url).pathname).toBe("/v1/alerts");
    expect(post.signal.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(ONE_TIMEOUT);

    expect(post.signal.aborted).toBe(true);
  });
});
