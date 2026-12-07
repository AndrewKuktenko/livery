import { apiKeyPrefix } from "@livery/contract";
import { NoBundleError } from "liverymail";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
  tempCacheDir,
  type FakeBundleServer,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const input = { template: "welcome", data: { name: "Ada" } };
/** Longer than one jittered poll interval (about 60 s), shorter than two. */
const ONE_POLL = 70_000;

/** A bundle whose welcome subject says which Workspace and Version it is. */
function bundleFor(name: string, version = 1) {
  return makeBundle(version, {
    welcome: { subject: `${name} v${version}`, html: "<p>Hi {{ name }}</p>" },
  });
}

function publishBoth(server: FakeBundleServer) {
  server.publish(bundleFor("Maple Court"));
  server.publish(bundleFor("Harbor Lodge"), { to: server.otherWorkspace });
}

describe("an Account send key", () => {
  test("fetches the bundle of the Workspace it names, by ID", async () => {
    const server = createFakeBundleServer();
    publishBoth(server);
    const maple = startLivery(
      sdkOptions(server, { apiKey: server.accountKey, workspace: server.workspace }),
    );
    const harbor = startLivery(
      sdkOptions(server, { apiKey: server.accountKey, workspace: server.otherWorkspace }),
    );

    expect((await maple.render(input)).subject).toBe("Maple Court v1");
    expect((await harbor.render(input)).subject).toBe("Harbor Lodge v1");
    const urls = server.requests.map((r) => new URL(r.url));
    expect(urls.every((url) => url.searchParams.has("workspace"))).toBe(true);
  });

  test("fetches the bundle of the Workspace it names by slug, and then keeps to that Workspace", async () => {
    vi.useFakeTimers();
    try {
      const server = createFakeBundleServer();
      publishBoth(server);
      const errors: Error[] = [];
      const livery = startLivery(
        sdkOptions(server, {
          apiKey: server.accountKey,
          workspace: server.otherSlug,
          onError: (error) => errors.push(error),
        }),
      );
      expect((await livery.render(input)).subject).toBe("Harbor Lodge v1");

      // A genuinely signed bundle for another Workspace, served under that slug, is refused.
      server.publish(bundleFor("Elsewhere", 2), {
        to: server.otherWorkspace,
        tamper: "other-workspace",
      });
      await vi.advanceTimersByTimeAsync(ONE_POLL);
      expect(errors.map((e) => e.message)).toEqual([expect.stringMatching(/signed for Workspace/)]);
      expect((await livery.render(input)).subject).toBe("Harbor Lodge v1");
    } finally {
      vi.useRealTimers();
    }
  });

  test("refuses a bundle signed for another Workspace than the ID it names", async () => {
    const server = createFakeBundleServer();
    server.publish(bundleFor("Elsewhere"), { tamper: "other-workspace" });
    const livery = startLivery(
      sdkOptions(server, { apiKey: server.accountKey, workspace: server.workspace }),
    );
    await expect(livery.render(input)).rejects.toThrow(/signed for Workspace/);
  });

  test("with no Workspace named, renders nothing and says to name one", async () => {
    const server = createFakeBundleServer();
    publishBoth(server);
    const livery = startLivery(sdkOptions(server, { apiKey: server.accountKey }));
    const failure = await livery.render(input).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NoBundleError);
    expect(String((failure as Error).cause)).toMatch(/name the Workspace/);
  });

  test("keeps one disk cache per Workspace it names", async () => {
    const server = createFakeBundleServer();
    publishBoth(server);
    const cacheDir = tempCacheDir();
    const options = { apiKey: server.accountKey, cacheDir };
    await startLivery(sdkOptions(server, { ...options, workspace: server.workspace })).render(
      input,
    );
    await startLivery(sdkOptions(server, { ...options, workspace: server.otherWorkspace })).render(
      input,
    );

    server.goOffline();
    const maple = startLivery(sdkOptions(server, { ...options, workspace: server.workspace }));
    expect((await maple.render(input)).subject).toBe("Maple Court v1");
  });
});

describe("send keys", () => {
  test("a test send key works as a live one does", async () => {
    const server = createFakeBundleServer();
    publishBoth(server);
    const testKey = `${apiKeyPrefix({ mode: "test", kind: "send" }, server.workspace)}test`;
    const livery = startLivery(sdkOptions(server, { apiKey: testKey }));
    expect((await livery.render(input)).subject).toBe("Maple Court v1");
  });
});
