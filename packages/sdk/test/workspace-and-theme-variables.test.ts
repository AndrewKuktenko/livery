/**
 * Slots read `workspace.*` (the Workspace details) and `theme.*` from the bundle that renders
 * (docs/adr/0056), and a payload's own top-level `workspace` or `theme` wins.
 */
import type { Bundle } from "@livery/contract";
import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const READS = "<p>[{{ workspace.name }}|{{ workspace.phone }}|{{ theme.senderName }}]</p>";

function bundle(workspace?: Record<string, string>): Bundle {
  return {
    ...makeBundle(3, { welcome: { subject: "Hi", html: READS } }, { senderName: "Pier 39" }),
    ...(workspace && { workspace }),
  };
}

function serving(published: Bundle, strict = false) {
  const server = createFakeBundleServer();
  server.publish(published);
  return startLivery(sdkOptions(server, { strict }));
}

const input = { template: "welcome", data: { name: "Ada" } };

describe("workspace and theme variables", () => {
  test("Slots read the Workspace details and the Theme the bundle has", async () => {
    const livery = serving(bundle({ name: "Harbor Lodge", phone: "555-0100" }));

    expect((await livery.render(input)).html).toBe("<p>[Harbor Lodge|555-0100|Pier 39]</p>");
  });

  test("details the bundle doesn't have read as empty, even in strict mode", async () => {
    const livery = serving(bundle(), true);

    expect((await livery.render(input)).html).toBe("<p>[||Pier 39]</p>");
  });

  test("the payload's own top-level workspace and theme win", async () => {
    const livery = serving(bundle({ name: "Harbor Lodge", phone: "555-0100" }));

    const email = await livery.render({
      ...input,
      data: { workspace: { name: "Mine", phone: "1" }, theme: { senderName: "Me" } },
    });
    expect(email.html).toBe("<p>[Mine|1|Me]</p>");
  });
});
