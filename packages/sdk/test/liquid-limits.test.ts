import { RenderLimitError } from "liverymail";
import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

/**
 * The SDK's own limits, for bundles that never went through the publish allowlist (a bug, an old
 * Version, or a tampered file). Each bundle here is served as-is, so these are the last line.
 */
function sdkServing(html: string, subject = "Hi") {
  const server = createFakeBundleServer();
  server.publish(makeBundle(1, { welcome: { subject, html } }));
  return startLivery(sdkOptions(server));
}

/** A loop of 1,000 that the publish allowlist would reject for having no limit. */
function loop(variable: string, body: string): string {
  return `{% for ${variable} in (1..1000) %}${body}{% endfor %}`;
}

describe("render() limits on Liquid people write", () => {
  test("a pathological loop fails with a limit error instead of hanging", async () => {
    const livery = sdkServing(loop("a", loop("b", loop("c", "x"))));

    // The limit counts work, not time, so it fails the same way on any machine; a render that
    // hung instead would fail this test on Vitest's timeout.
    await expect(livery.render({ template: "welcome", data: {} })).rejects.toThrow(
      RenderLimitError,
    );
  });

  test("a huge allocation fails with a limit error", async () => {
    const livery = sdkServing("{% for n in (1..1000000000) %}{% break %}{% endfor %}");

    await expect(livery.render({ template: "welcome", data: {} })).rejects.toThrow(
      RenderLimitError,
    );
  });

  test("a template too long to parse fails with a limit error", async () => {
    const livery = sdkServing(`<p>${"x".repeat(2_000_000)}</p>`);

    await expect(livery.render({ template: "welcome", data: {} })).rejects.toThrow(
      RenderLimitError,
    );
  });

  test.each(["include", "render", "layout"])(
    "the %s tag can't read files from the host",
    async (tag) => {
      const livery = sdkServing(
        `<p>{% ${tag} "package.json" %}</p>`,
        `{% ${tag} "package.json" %}`,
      );

      const rendering = livery.render({ template: "welcome", data: {} });
      await expect(rendering).rejects.toThrow(/can't read files/);
    },
  );
});
