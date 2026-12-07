/**
 * Designed bodies through the SDK (spec #27): a Body design compiles at publish, so the SDK
 * renders a designed Template's email like any other. These use the API's golden files: the
 * compiled conditional design (`design-conditional.html`) as the bundle serves it, and the
 * render the API's own SDK test recorded for it (`design-conditional.rendered.html`).
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vitest";
import {
  closeStartedLiveries,
  createFakeBundleServer,
  makeBundle,
  sdkOptions,
  startLivery,
} from "./fake-bundle-server.ts";

afterEach(closeStartedLiveries);

const golden = (file: string) =>
  readFileSync(new URL(`../../../apps/api/test/golden/${file}`, import.meta.url), "utf8");

const template = "booking.confirmed";
const sample = { firstName: "Ada", reference: "B-1042", date: "12 May" };

/** The Workspace sends the designed email. */
function designedBundle() {
  const designed = {
    subject: "Booking {{ reference }}",
    html: golden("design-conditional.html"),
    text: golden("design-conditional.txt"),
  };
  return makeBundle(3, { [template]: designed });
}

function serving(bundle: ReturnType<typeof designedBundle>) {
  const server = createFakeBundleServer();
  server.publish(bundle);
  return startLivery(sdkOptions(server));
}

describe("a designed Template through the SDK", () => {
  test("renders the golden HTML, the conditionals deciding with the payload", async () => {
    const livery = serving(designedBundle());

    const email = await livery.render({ template, data: sample });

    expect(email.html).toBe(golden("design-conditional.rendered.html"));
    expect(email.subject).toBe("Booking B-1042");
    expect(email.text).toContain("Shown: the reference is B-1042");
    expect(email.text).not.toContain("Hidden");

    const other = await livery.render({ template, data: { ...sample, reference: "B-7" } });
    expect(other.html).not.toContain("Shown:");
    expect(other.html).toContain("Hello Ada");
  });
});
