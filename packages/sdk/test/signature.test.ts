import { createLivery } from "liverymail";
import { describe, expect, test } from "vitest";
import { createFakeBundleServer, sdkOptions, welcomeBundle } from "./fake-bundle-server.ts";

const input = { template: "welcome", data: { name: "Ada" } };

describe("signed bundles", () => {
  test.each(["unsigned", "forged-signature", "swapped-file"] as const)(
    "with no good bundle yet, render() rejects a %s bundle",
    async (tamper) => {
      const server = createFakeBundleServer();
      server.publish(welcomeBundle(1), { tamper });
      const livery = createLivery(sdkOptions(server));

      await expect(livery.render(input)).rejects.toThrow(/signature|SHA-256/i);
      livery.close();
    },
  );

  test("another Workspace's genuinely signed bundle is rejected", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1), { tamper: "other-workspace" });
    const livery = createLivery(sdkOptions(server));

    await expect(livery.render(input)).rejects.toThrow(/signed for Workspace/);
    livery.close();
  });

  test("an API key that doesn't name its Workspace is refused before anything is fetched", () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));

    expect(() => createLivery(sdkOptions(server, { apiKey: "lv_test" }))).toThrow(
      /isn't a Livery API key/,
    );
    expect(server.requests).toEqual([]);
  });

  test("a bundle signed under a key ID the SDK doesn't trust is rejected", async () => {
    const server = createFakeBundleServer();
    server.publish(welcomeBundle(1));
    const livery = createLivery(
      sdkOptions(server, {
        publicKeys: { "some-other-key": Object.values(server.publicKeys)[0]! },
      }),
    );

    await expect(livery.render(input)).rejects.toThrow(/key/i);
    livery.close();
  });
});
