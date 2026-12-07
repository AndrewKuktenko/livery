import { expect, test, type FrameLocator, type Locator } from "@playwright/test";
import {
  card,
  DESKTOP,
  gapBetween,
  openDesigner,
  PHONE,
  seedDesign,
  sentEmail,
  shot,
  showView,
} from "./designer-kit.ts";

/**
 * A Text's headings and lists, on the canvas as in the sent email: a heading scales from the
 * Text's size with a line height in proportion (packages/compile/src/headings.ts), and the
 * Text's paragraph spacing is between its list's items too (docs/adr/0089).
 */

const design = [
  { id: "el_big", type: "text", style: { fontSize: 32, lineHeight: 40, paragraphSpacing: 12 } },
];
const texts = {
  "el_big.text":
    "<h1>A heading big enough to run over two lines</h1><p>Bring</p><ul><li>Passport</li><li>Booking</li></ul>",
};

/** The heading's size and line height, and its height, where `scope` draws it. */
async function heading(scope: Locator | FrameLocator) {
  return scope
    .locator("h1")
    .first()
    .evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        size: style.fontSize,
        line: style.lineHeight,
        lines: Math.round(
          node.getBoundingClientRect().height / Number.parseFloat(style.lineHeight),
        ),
      };
    });
}

for (const viewport of [DESKTOP, PHONE]) {
  test(`at ${String(viewport.width)} px a big heading's lines don't run together, and list items are spaced, on the canvas as sent`, async ({
    page,
  }) => {
    const person = await seedDesign(design, texts);
    await openDesigner(page, person, viewport);

    const canvas = await heading(card(page));
    expect(canvas).toMatchObject({ size: "64px", line: "76.8px" });
    expect(canvas.lines).toBeGreaterThanOrEqual(2);
    expect(await gapBetween(card(page), "Passport", "Booking")).toBe(12);
    expect(await gapBetween(card(page), "Bring", "Passport")).toBe(12);
    await shot(page, `g1-heading-list-${String(viewport.width)}`);

    // The Inbox view is a phone's: there the heading is two thirds as big (docs/adr/0104), its
    // lines still clear of each other.
    const sent = await sentEmail(page, "Passport");
    const inbox = await heading(sent);
    expect(inbox).toMatchObject({ size: "43px", line: "51.6px" });
    expect(await gapBetween(sent, "Passport", "Booking")).toBe(12);
    expect(await gapBetween(sent, "Bring", "Passport")).toBe(12);
    await showView(page, viewport === DESKTOP ? "Desktop" : "Mobile");
  });
}
