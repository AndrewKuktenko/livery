import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import {
  body,
  card,
  designer,
  openDesigner,
  seedDesign,
  selectBlock,
  sentEmail,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";

/**
 * The canvas lays the email out as the sent email is laid out: every block's content is as far
 * from the card's left edge and from its right edge as in the compiled email, at the top of the
 * email, in a Box, in Columns, in a Box holding Columns, in a conditional and in a Box outside
 * the card. What the designer adds to change a block (its drag handle, its name, its "+", the
 * selected block's outline) lies over the email and takes no room in it.
 */

/** A cream card on a slate page: rounded, outlined and floating, at the narrowest width. */
const FRAME = {
  backgroundColor: "#1e293b",
  cardColor: "#fdf6ec",
  emailWidth: "480",
  cardRadius: "16",
  cardBorderWidth: "2",
  cardBorderColor: "#0f766e",
  cardPadding: "32",
  cardMargin: "24",
};
const PHOTO = "https://pictures.livery.example/wide.png";
const picture = (id: string) => ({ id, type: "image", src: PHOTO, style: { padding: "0" } });

const elements = [
  { id: "el_top", type: "text" },
  { id: "el_photo", type: "image", src: PHOTO },
  {
    id: "el_box",
    type: "section",
    style: { margin: 20, padding: "12px 16px", backgroundColor: "#e8dcc8", borderWidth: 2 },
    children: [{ id: "el_boxed", type: "text" }, picture("el_boxphoto")],
  },
  {
    id: "el_cols",
    type: "columns",
    widths: [30, 70],
    children: [
      [picture("el_leftphoto")],
      [{ id: "el_right", type: "text" }, picture("el_rightphoto")],
    ],
  },
  {
    id: "el_rows",
    type: "section",
    style: { padding: "10px", backgroundColor: "#dbeafe" },
    children: [
      { id: "el_rowstext", type: "text" },
      {
        id: "el_rowscols",
        type: "columns",
        children: [[picture("el_rowsleft")], [picture("el_rowsright")]],
      },
    ],
  },
  {
    id: "el_if",
    type: "conditional",
    condition: { variable: "discount" },
    children: [{ id: "el_offer", type: "text" }],
  },
  {
    id: "el_out",
    type: "section",
    outside: true,
    style: { padding: "8px 12px" },
    children: [
      { id: "el_unsub", type: "text", style: { color: "#ffffff" } },
      picture("el_outphoto"),
    ],
  },
];
const words = {
  "el_top.text": "<p>Plain words at the top.</p>",
  "el_boxed.text": "<p>Words in a box.</p>",
  "el_right.text": "<p>Right column.</p>",
  "el_rowstext.text": "<p>Above the row.</p>",
  "el_offer.text": "<p>Shown with a discount.</p>",
  "el_unsub.text": "<p>Unsubscribe here.</p>",
  ...Object.fromEntries(
    ["photo", "boxphoto", "leftphoto", "rightphoto", "rowsleft", "rowsright", "outphoto"].map(
      (name) => [`el_${name}.alt`, "A grey picture"],
    ),
  ),
};

type Probe = { name: string; text: string } | { name: string; picture: number };
/** Every block's content, by where it is. The pictures are in the order the email has them. */
const PROBES: Probe[] = [
  { name: "a text at the top", text: "Plain words at the top." },
  { name: "an image at the top", picture: 0 },
  { name: "a text in a Box with a margin", text: "Words in a box." },
  { name: "an image filling a Box with a margin", picture: 1 },
  { name: "an image filling the left column", picture: 2 },
  { name: "a text in the right column", text: "Right column." },
  { name: "an image filling the right column", picture: 3 },
  { name: "a text in a Box holding columns", text: "Above the row." },
  { name: "the left column of a Box's row", picture: 4 },
  { name: "the right column of a Box's row", picture: 5 },
  { name: "a text in a conditional", text: "Shown with a discount." },
  { name: "a text in a Box outside the card", text: "Unsubscribe here." },
  { name: "an image filling a Box outside the card", picture: 6 },
];

interface Gaps {
  left: number;
  right: number;
}

/**
 * How far each probe's content is from the card's left edge and from its right one, in `root`:
 * the canvas (its card is `[data-testid="email-body"]`) or the compiled email (its card is as
 * wide as its first section).
 */
async function gaps(root: Locator, cardSelector: string): Promise<Record<string, Gaps>> {
  return root.evaluate(
    (node, { probes, cardAt, photo }) => {
      const cardBox = node.querySelector(cardAt)!.getBoundingClientRect();
      const pictures = [...node.querySelectorAll(`img[src="${photo}"]`)];
      const found: Record<string, { left: number; right: number }> = {};
      for (const probe of probes) {
        const element =
          "text" in probe
            ? [...node.querySelectorAll("p")].find((p) => p.textContent?.trim() === probe.text)
            : pictures[probe.picture];
        if (!element) throw new Error(`Nothing found for ${probe.name}`);
        const box = element.getBoundingClientRect();
        found[probe.name] = {
          left: Math.round((box.left - cardBox.left) * 10) / 10,
          right: Math.round((cardBox.right - box.right) * 10) / 10,
        };
      }
      return found;
    },
    { probes: PROBES, cardAt: cardSelector, photo: PHOTO },
  );
}

/** The compiled email's card: its sections (`lv-card`, with space around it) are all as wide as the first. */
const SENT_CARD = "div.lv-card";

/** The email as it's sent (the drafts compiled), laid out in a window `width` wide. */
async function compiledAt(page: Page, person: SeededPerson, width: number): Promise<Page> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const sent = await page.context().newPage();
  await sent.setViewportSize({ width, height: 1200 });
  await sent.setContent(html);
  await expect(sent.locator(`img[src="${PHOTO}"]`).first()).toBeVisible();
  return sent;
}

function expectSameGaps(canvas: Record<string, Gaps>, sent: Record<string, Gaps>): void {
  for (const { name } of PROBES) {
    for (const side of ["left", "right"] as const) {
      const [here, there] = [canvas[name]![side], sent[name]![side]];
      expect(
        Math.abs(here - there),
        `${name}: ${String(here)}px from the card's ${side} edge on the canvas, ${String(there)}px in the sent email`,
      ).toBeLessThanOrEqual(1);
    }
  }
}

async function open(page: Page, viewport: { width: number; height: number }) {
  // The pictures are served here: the suite is offline.
  await page.context().route(PHOTO, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><rect width="1200" height="300" fill="#94a3b8"/></svg>',
    }),
  );
  const person = await seedDesign(elements, words, FRAME);
  await openDesigner(page, person, viewport);
  await expect(designer(page).locator(`img[src="${PHOTO}"]`)).toHaveCount(7);
  return person;
}

test("on Desktop every block's content is as far from the card's left and right edges on the canvas as in the sent email", async ({
  page,
}) => {
  // Wide enough for the canvas to show the email at its own width.
  const person = await open(page, { width: 1440, height: 1400 });
  await expect(card(page)).toHaveCSS("width", "480px");
  const canvas = await gaps(designer(page), '[data-testid="email-body"]');
  await shot(page, "aligned-1440-desktop-canvas");

  const sent = await compiledAt(page, person, 1000);
  await shot(sent, "aligned-1440-desktop-sent");
  expectSameGaps(canvas, await gaps(sent.locator("body"), SENT_CARD));
});

test("on Mobile every block's content is as far from the card's left and right edges on the canvas as in the Inbox view's email", async ({
  page,
}) => {
  await open(page, { width: 1280, height: 1400 });
  await showView(page, "Mobile");
  // A phone's 375px, less the 24px of page shown each side of the card (docs/adr/0109).
  await expect(card(page)).toHaveCSS("width", "327px");
  const canvas = await gaps(designer(page), '[data-testid="email-body"]');
  await shot(page, "aligned-1280-mobile-canvas");

  const frame: FrameLocator = await sentEmail(page, "Plain words at the top.");
  await shot(page, "aligned-1280-mobile-inbox");
  expectSameGaps(canvas, await gaps(frame.locator("body"), SENT_CARD));
});

test("at 1280 a text is as far from the card's left edge as from its right, and the selected block's outline is the block's own box", async ({
  page,
}) => {
  await open(page, { width: 1280, height: 1400 });
  const canvas = await gaps(designer(page), '[data-testid="email-body"]');
  for (const name of ["a text at the top", "a text in a conditional"]) {
    expect(canvas[name]!.left, name).toBe(canvas[name]!.right);
  }

  // Selected, a text shows its outline: around the block, the same on both sides of the card.
  await selectBlock(page, /^Text "Plain words at the top/);
  const outlined = body(page).getByRole("group", { name: /^Text "Plain words at the top/ });
  await expect(outlined).toBeVisible();
  await shot(page, "aligned-1280-selected-text");
  const edges = await outlined.evaluate((node) => {
    const cardBox = node.closest('[data-testid="email-body"]')!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    // What it's outlined with reaches this far outside its box (an outline's offset, a ring).
    const reach = Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth);
    return {
      left: box.left - cardBox.left,
      right: cardBox.right - box.right,
      reach,
      border: Number.parseFloat(style.borderLeftWidth),
      shadow: style.boxShadow,
    };
  });
  expect(edges.left).toBe(edges.right);
  // The outline is drawn inside the block's box: nothing of it past the card's edge, and no
  // border that would push the text in.
  expect(edges.reach).toBeLessThanOrEqual(0);
  expect(edges.border).toBe(0);
  expect(edges.shadow).toBe("none");
  // The text didn't move when it was selected.
  const selected = await gaps(designer(page), '[data-testid="email-body"]');
  expect(selected["a text at the top"]).toEqual(canvas["a text at the top"]);
});
