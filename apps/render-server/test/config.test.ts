/**
 * What main.ts decides from the environment before the server exists, tested at its entry point
 * (docs/adr/0030).
 */
import { apiKeyPrefix } from "@livery/contract";
import { describe, expect, test } from "vitest";
import { configFromEnv } from "../src/config.ts";

const WORKSPACE = "6f1c2a4e-9b3d-4c8e-a1f2-3d4e5f6a7b8c";
const SDK_KEY = `${apiKeyPrefix({ mode: "live", kind: "send" }, WORKSPACE)}secret`;

describe("configFromEnv", () => {
  test("self-hosted by default: the one SDK key, with the SDK's default disk cache", () => {
    expect(configFromEnv({ LIVERY_SDK_KEY: SDK_KEY })).toEqual({
      mode: "self-hosted",
      sdkKey: SDK_KEY,
    });
  });

  test("self-hosted takes the API URL, public keys and cache directory", () => {
    expect(
      configFromEnv({
        LIVERY_RENDER_MODE: "self-hosted",
        LIVERY_SDK_KEY: SDK_KEY,
        LIVERY_API_URL: "http://localhost:8787",
        LIVERY_PUBLIC_KEYS: '{"dev-2026":"abc"}',
        LIVERY_CACHE_DIR: "/var/cache/livery",
      }),
    ).toEqual({
      mode: "self-hosted",
      sdkKey: SDK_KEY,
      apiUrl: "http://localhost:8787",
      publicKeys: { "dev-2026": "abc" },
      cacheDir: "/var/cache/livery",
    });
    expect(configFromEnv({ LIVERY_SDK_KEY: SDK_KEY, LIVERY_CACHE_DIR: "off" })).toMatchObject({
      cacheDir: false,
    });
    expect(configFromEnv({ LIVERY_SDK_KEY: SDK_KEY, LIVERY_WORKSPACE: "fernwick-house" })).toEqual({
      mode: "self-hosted",
      sdkKey: SDK_KEY,
      workspace: "fernwick-house",
    });
  });

  test("self-hosted refuses to start without an SDK key, or with a key that isn't one", () => {
    expect(() => configFromEnv({})).toThrow("LIVERY_SDK_KEY");
    expect(() => configFromEnv({ LIVERY_SDK_KEY: "lv_sdk_nope" })).toThrow("isn't a send key");
    expect(() =>
      configFromEnv({
        LIVERY_SDK_KEY: `${apiKeyPrefix({ mode: "live", kind: "developer" }, WORKSPACE)}secret`,
      }),
    ).toThrow("isn't a send key");
  });

  test("hosted takes its limits, and has no key of its own", () => {
    expect(configFromEnv({ LIVERY_RENDER_MODE: "hosted" })).toEqual({ mode: "hosted" });
    expect(
      configFromEnv({
        LIVERY_RENDER_MODE: "hosted",
        LIVERY_MAX_WORKSPACES: "50",
        LIVERY_RATE_LIMIT_PER_SECOND: "20",
        LIVERY_RATE_LIMIT_BURST: "40",
      }),
    ).toEqual({ mode: "hosted", maxWorkspaces: 50, rateLimit: { perSecond: 20, burst: 40 } });
  });

  test("hosted refuses a disk cache or a single SDK key, so nothing reaches the disk by mistake", () => {
    expect(() =>
      configFromEnv({ LIVERY_RENDER_MODE: "hosted", LIVERY_CACHE_DIR: "/var/cache" }),
    ).toThrow("keeps nothing on disk");
    expect(() => configFromEnv({ LIVERY_RENDER_MODE: "hosted", LIVERY_SDK_KEY: SDK_KEY })).toThrow(
      "LIVERY_SDK_KEY",
    );
    expect(() =>
      configFromEnv({ LIVERY_RENDER_MODE: "hosted", LIVERY_WORKSPACE: "fernwick-house" }),
    ).toThrow("LIVERY_WORKSPACE");
  });

  test("refuses values it can't use, naming the variable", () => {
    for (const [env, name] of [
      [{ LIVERY_RENDER_MODE: "cloud" }, "LIVERY_RENDER_MODE"],
      [{ LIVERY_SDK_KEY: SDK_KEY, LIVERY_PUBLIC_KEYS: "not json" }, "LIVERY_PUBLIC_KEYS"],
      [{ LIVERY_SDK_KEY: SDK_KEY, LIVERY_PUBLIC_KEYS: '{"a":1}' }, "LIVERY_PUBLIC_KEYS"],
      [{ LIVERY_SDK_KEY: SDK_KEY, LIVERY_PUBLIC_KEYS: '["a"]' }, "LIVERY_PUBLIC_KEYS"],
      [{ LIVERY_RENDER_MODE: "hosted", LIVERY_MAX_WORKSPACES: "0" }, "LIVERY_MAX_WORKSPACES"],
      [
        { LIVERY_RENDER_MODE: "hosted", LIVERY_RATE_LIMIT_BURST: "lots" },
        "LIVERY_RATE_LIMIT_BURST",
      ],
      [
        { LIVERY_RENDER_MODE: "hosted", LIVERY_RATE_LIMIT_PER_SECOND: "-1" },
        "LIVERY_RATE_LIMIT_PER_SECOND",
      ],
    ] as const) {
      expect(() => configFromEnv(env)).toThrow(name);
    }
  });
});
