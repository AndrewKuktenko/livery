import { createLivery } from "liverymail";
import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  sdkOptions,
  startLivery,
  welcomeBundle,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const input = { template: "welcome", data: { name: "Ada" } };

describe("createLivery() refuses options that could never work, before any request", () => {
  test.each([
    ["a live developer key", "lv_live_developer_"],
    ["a test developer key", "lv_test_developer_"],
    ["a CLI key from before v3", "lv_cli_"],
  ])(
    "%s, which can write drafts, is refused and the message says to use a send key",
    (_, prefix) => {
      const server = createFakeBundleServer();
      const developerKey = `${prefix}${server.workspace}_secret123`;

      expect(() => createLivery(sdkOptions(server, { apiKey: developerKey }))).toThrow(
        /developer key.*send key \(lv_live_send_/,
      );
      expect(() => createLivery(sdkOptions(server, { apiKey: developerKey }))).not.toThrow(
        /secret123/,
      );
      expect(server.requests).toEqual([]);
    },
  );

  test("an empty or missing apiKey, as from an unset environment variable, is named as such", () => {
    const server = createFakeBundleServer();

    for (const apiKey of ["", "  ", undefined]) {
      expect(() => createLivery(sdkOptions(server, { apiKey: apiKey as string }))).toThrow(
        /apiKey is empty.*LIVERY_SEND_KEY/,
      );
    }
  });

  test("a publicKeys value that isn't an Ed25519 public key names its key ID", () => {
    const server = createFakeBundleServer();

    expect(() => createLivery(sdkOptions(server, { publicKeys: { dev: "not-a-key" } }))).toThrow(
      `publicKeys["dev"] isn't a base64url Ed25519 public key`,
    );
  });

  test("a baseUrl that isn't an http(s) URL is named in the message", () => {
    const server = createFakeBundleServer();

    for (const baseUrl of ["localhost:8899", "api.liverymail.com", "ftp://api.livery.test"]) {
      expect(() => createLivery(sdkOptions(server, { baseUrl }))).toThrow(
        `baseUrl "${baseUrl}" isn't an http or https URL`,
      );
    }
  });
});

describe("baseUrl", () => {
  test("keeps a path prefix, for a Livery API served below one", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const prefixed: typeof fetch = async (request, init) => {
      const url = new URL(new Request(request, init).url);
      if (!url.pathname.startsWith("/livery/")) return new Response(null, { status: 404 });
      url.pathname = url.pathname.slice("/livery".length);
      return server.fetch(new Request(url, new Request(request, init)));
    };

    for (const baseUrl of [`${server.baseUrl}/livery`, `${server.baseUrl}/livery/`]) {
      const livery = startLivery(sdkOptions(server, { baseUrl, fetch: prefixed }));
      expect((await livery.render(input)).subject).toBe("Welcome (v1)");
    }
    expect(new URL(server.requests[0]!.url).pathname).toBe("/v1/bundle");
  });
});
