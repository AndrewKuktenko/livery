import { BundleRejectedError, createLivery, type Livery, type LiveryErrorEvent } from "liverymail";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeBundleServer, sdkOptions, welcomeBundle } from "./fake-bundle-server.ts";

type OnError = (error: Error, event: LiveryErrorEvent) => void;

const input = { template: "welcome", data: { name: "Ada" } };
/** Longer than one jittered poll interval (about 60 s), shorter than two. */
const ONE_POLL = 70_000;

let livery: Livery | undefined;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  livery?.close();
  vi.useRealTimers();
});

function paths(requests: Request[]) {
  return requests.map((r) => new URL(r.url).pathname.replace(/[0-9a-f]{64}$/, "<sha256>"));
}

describe("polling", () => {
  test("a newly published Version is used on the first render after the next poll", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    livery = createLivery(sdkOptions(server));
    expect((await livery.render(input)).version).toBe(1);

    server.publish(welcomeBundle(2));
    expect((await livery.render(input)).version).toBe(1);

    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(await livery.render(input)).toMatchObject({ subject: "Welcome (v2)", version: 2 });
  });

  test("polls about every 60 seconds with If-None-Match, and a 304 fetches nothing more", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    livery = createLivery(sdkOptions(server));
    await livery.render(input);
    expect(paths(server.requests)).toEqual(["/v1/bundle", "/v1/bundle/files/<sha256>"]);
    const etag = (await server.fetch(`${server.baseUrl}/v1/bundle`)).headers.get("etag");
    server.requests.length = 0;

    await vi.advanceTimersByTimeAsync(50_000);
    expect(server.requests).toEqual([]);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(paths(server.requests)).toEqual(["/v1/bundle"]);
    expect(server.requests[0]!.headers.get("if-none-match")).toBe(etag);

    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(paths(server.requests)).toEqual(["/v1/bundle", "/v1/bundle"]);
    expect((await livery.render(input)).version).toBe(1);
  });

  test("a bad signature on a new Version is rejected and the last good bundle stays in use", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    livery = createLivery(sdkOptions(server));
    await livery.render(input);

    server.publish(welcomeBundle(2), { tamper: "forged-signature" });
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect((await livery.render(input)).version).toBe(1);

    server.publish(welcomeBundle(3), { tamper: "swapped-file" });
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect((await livery.render(input)).version).toBe(1);

    server.publish(welcomeBundle(4));
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect((await livery.render(input)).version).toBe(4);
  });

  test("while Livery is unreachable, polls fail quietly and the last good bundle stays in use", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    livery = createLivery(sdkOptions(server));
    await livery.render(input);

    server.goOffline();
    await vi.advanceTimersByTimeAsync(3 * ONE_POLL);
    expect((await livery.render(input)).version).toBe(1);
  });

  test("a replayed older Version, genuinely signed, is refused and the newer one stays in use", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(2));
    const onError = vi.fn<OnError>();
    livery = createLivery(sdkOptions(server, { onError }));
    expect((await livery.render(input)).version).toBe(2);

    server.publish(welcomeBundle(1));
    await vi.advanceTimersByTimeAsync(ONE_POLL);

    expect((await livery.render(input)).version).toBe(2);
    expect(onError).toHaveBeenCalledWith(expect.any(BundleRejectedError), { type: "poll" });
    expect(onError.mock.calls[0]![0].message).toMatch(/Version 1.*older than.*Version 2/);
  });

  test("each rejected bundle or failed poll is reported to onError once", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const onError = vi.fn<OnError>();
    livery = createLivery(sdkOptions(server, { onError }));
    await livery.render(input);
    expect(onError).not.toHaveBeenCalled();

    server.publish(welcomeBundle(2), { tamper: "forged-signature" });
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenLastCalledWith(expect.any(BundleRejectedError), { type: "poll" });

    server.goOffline();
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith(expect.any(Error), { type: "poll" });
    expect(onError.mock.lastCall![0].message).toMatch(/Couldn't reach Livery at https:/);
    expect((await livery.render(input)).version).toBe(1);
  });

  test("close() stops polling", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    livery = createLivery(sdkOptions(server));
    await livery.render(input);
    server.requests.length = 0;

    livery.close();
    await vi.advanceTimersByTimeAsync(3 * ONE_POLL);
    expect(server.requests).toEqual([]);
  });
});

describe("loadedVersion()", () => {
  test("is undefined until a bundle is loaded, then names the Version in use", async () => {
    const server = createFakeBundleServer();
    livery = createLivery(sdkOptions(server));
    await vi.advanceTimersByTimeAsync(0);
    expect(livery.loadedVersion()).toBeUndefined();

    server.publish(welcomeBundle(3));
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(livery.loadedVersion()).toBe(3);
  });

  test("stays on the last good Version while Livery is unreachable", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(2));
    livery = createLivery(sdkOptions(server));
    await vi.advanceTimersByTimeAsync(0);
    server.goOffline();

    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect(livery.loadedVersion()).toBe(2);
  });
});
