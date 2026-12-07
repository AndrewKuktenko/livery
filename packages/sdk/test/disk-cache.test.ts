import { chmodSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiveOptions, Livery } from "liverymail";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  sdkOptions,
  tempCacheDir,
  welcomeBundle,
  startLivery,
  type FakeBundleServer,
} from "./fake-bundle-server.ts";

const input = { template: "welcome", data: { name: "Ada" } };
const ONE_POLL = 70_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  closeStartedLiveries();
  vi.useRealTimers();
});

function start(server: FakeBundleServer, overrides: Partial<LiveOptions>): Livery {
  return startLivery(sdkOptions(server, overrides));
}

/** Runs an SDK against `server` until it has rendered once, so the bundle is cached. */
async function warmCache(server: FakeBundleServer, cacheDir: string): Promise<void> {
  const livery = start(server, { cacheDir });
  await livery.render(input);
  livery.close();
}

function corruptEveryFile(dir: string): void {
  for (const name of readdirSync(dir)) writeFileSync(join(dir, name), '{"manifest": tru');
}

const unreachable: typeof fetch = () => Promise.reject(new TypeError("fetch failed"));
const hanging: typeof fetch = () => new Promise<Response>(() => {});

describe("disk cache", () => {
  test("after a restart while Livery is unreachable, render() uses the cached bundle", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);

    const restarted = start(server, { cacheDir, fetch: unreachable });
    expect(await restarted.render(input)).toMatchObject({ subject: "Welcome (v1)", version: 1 });
  });

  test("on startup the cache is loaded before the first poll, so render() doesn't wait on the network", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);

    const restarted = start(server, { cacheDir, fetch: hanging });
    expect((await restarted.render(input)).version).toBe(1);
  });

  test("each new Version replaces the cached one", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    const livery = start(server, { cacheDir });
    await livery.render(input);

    server.publish(welcomeBundle(2));
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    livery.close();

    const restarted = start(server, { cacheDir, fetch: unreachable });
    expect((await restarted.render(input)).version).toBe(2);
  });

  test("a corrupt cache file is ignored and replaced with the next good bundle", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);
    corruptEveryFile(cacheDir);

    expect((await start(server, { cacheDir }).render(input)).version).toBe(1);

    const restarted = start(server, { cacheDir, fetch: unreachable });
    expect((await restarted.render(input)).version).toBe(1);
  });

  test("with a corrupt cache and Livery unreachable, render() rejects instead of crashing", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);
    corruptEveryFile(cacheDir);

    const restarted = start(server, { cacheDir, fetch: unreachable });
    await expect(restarted.render(input)).rejects.toThrow(/fetch failed/);
    await vi.advanceTimersByTimeAsync(ONE_POLL);
  });

  test("a cached bundle that no longer verifies is ignored", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);

    const otherKeys = createFakeBundleServer().publicKeys;
    const restarted = start(server, { cacheDir, fetch: unreachable, publicKeys: otherKeys });
    await expect(restarted.render(input)).rejects.toThrow(/fetch failed/);
  });

  test("SDKs with different API keys sharing a cache directory never read each other's bundle", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);

    const otherKey = `${server.apiKey}2`;
    const other = start(server, { apiKey: otherKey, cacheDir, fetch: unreachable });
    await expect(other.render(input)).rejects.toThrow(/fetch failed/);
  });

  test("after a restart, a Version older than the cached one is refused", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(5));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);

    server.publish(welcomeBundle(3));
    const restarted = start(server, { cacheDir });
    await vi.advanceTimersByTimeAsync(ONE_POLL);
    expect((await restarted.render(input)).version).toBe(5);
  });

  test("a cache directory other users can write to is never read, so nobody can plant an older bundle in it", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    await warmCache(server, cacheDir);
    chmodSync(cacheDir, 0o777);

    const restarted = start(server, { cacheDir, fetch: unreachable });

    await expect(restarted.render(input)).rejects.toThrow(/fetch failed/);
  });

  test("a cache directory other users can write to is never written either", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const cacheDir = tempCacheDir();
    chmodSync(cacheDir, 0o777);

    await start(server, { cacheDir }).render(input);

    expect(readdirSync(cacheDir)).toEqual([]);
  });

  test("by default the cache lives in a directory of the OS temp dir that only this user can open", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));

    await start(server, { cacheDir: undefined }).render(input);

    const dir = statSync(join(tmpdir(), `liverymail-${process.getuid!()}`));
    expect(dir.isDirectory()).toBe(true);
    expect(dir.uid).toBe(process.getuid!());
    expect(dir.mode & 0o777).toBe(0o700);
  });

  test("an unwritable cache directory doesn't stop the SDK from rendering", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const notADirectory = join(tempCacheDir(), "file");
    writeFileSync(notADirectory, "");

    const livery = start(server, { cacheDir: notADirectory });
    expect((await livery.render(input)).version).toBe(1);
  });
});
