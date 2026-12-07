import { expect, test, type Page } from "@playwright/test";
import {
  body,
  card,
  DESKTOP,
  openDesigner,
  PHONE,
  pointAtBlockOf,
  seedDesign,
  shot,
} from "./designer-kit.ts";

/**
 * Where a Box outside the card starts or ends the email, or follows another, the canvas draws no
 * card there: the card ends where its last block does, and nothing of it (an empty card, the
 * slivers of its round corners) shows before, between or after the Boxes. The Box's name and its
 * "+" read on a dark page.
 */

const FRAME = {
  backgroundColor: "#1e293b",
  cardColor: "#fdf6ec",
  cardRadius: "16",
  cardBorderWidth: "2",
  cardBorderColor: "#0f766e",
  cardPadding: "32",
  cardMargin: "24",
};
const CARD = "rgb(253, 246, 236)";

const text = (id: string) => ({ id, type: "text" });
const outside = (id: string) => ({
  id,
  type: "section",
  outside: true,
  children: [{ id: `${id}words`, type: "text", style: { color: "#ffffff", fontSize: 12 } }],
});
const words = {
  "el_hi.text": "<p>Thanks for booking with us.</p>",
  "el_bye.text": "<p>See you soon.</p>",
  "el_o1words.text": "<p>Unsubscribe from these emails</p>",
  "el_o2words.text": "<p>Our address, for the record</p>",
};

/** The top and bottom of the card, of the email's list and of each of its blocks, on the canvas. */
async function edges(page: Page) {
  return card(page).evaluate((node) => {
    const list = node.querySelector("ol[data-root]")!;
    const [cardBox, listBox, ...blocks] = [
      node,
      list,
      ...list.querySelectorAll(":scope > li[data-element]"),
    ].map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top * 10) / 10, bottom: Math.round(rect.bottom * 10) / 10 };
    });
    return {
      card: cardBox!,
      list: listBox!,
      blocks,
      // Whatever of the card is drawn where one ends or starts beside a Box outside it.
      cardEnds: list.querySelectorAll('[data-testid="card-end"]').length,
      cardStarts: list.querySelectorAll('[data-testid="card-start"]').length,
    };
  });
}

/**
 * The colours at the canvas's pixels just under (or over) a block's corners, where a sliver of
 * the card would show: read from a screenshot.
 */
async function coloursBeside(page: Page, index: number, side: "over" | "under") {
  const block = body(page).locator(":scope > li[data-element]").nth(index);
  // To the middle, not just into view: the pixels read lie past the block's edge, and a block
  // brought only just into view can leave them off the bottom of the window.
  await block.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await block.boundingBox())!;
  const y = side === "under" ? box.y + box.height + 3 : box.y - 3;
  const shotBytes = await page.screenshot({
    clip: { x: box.x, y: y - 1, width: box.width, height: 2 },
    animations: "disabled",
  });
  return page.evaluate(
    async ({ data, width }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const scale = image.width / width;
      const at = (x: number) => {
        const [r, g, b] = context.getImageData(Math.round(x * scale), 0, 1, 1).data;
        return `rgb(${String(r)}, ${String(g)}, ${String(b)})`;
      };
      // At each corner, and across the block.
      return [2, 6, width / 4, width / 2, (3 * width) / 4, width - 7, width - 3].map(at);
    },
    { data: shotBytes.toString("base64"), width: box.width },
  );
}

for (const [width, viewport] of [
  [1280, DESKTOP],
  [390, PHONE],
] as const) {
  test(`at ${String(width)}, after a Box outside the card that ends the email there is no card: the email ends where the Box does`, async ({
    page,
  }) => {
    const person = await seedDesign([text("el_hi"), outside("el_o1")], words, FRAME);
    await openDesigner(page, person, viewport);

    const at = await edges(page);
    expect(at.cardEnds).toBe(1);
    expect(at.cardStarts).toBe(0);
    // Nothing is under the Box: the list and the card end with it.
    expect(at.list.bottom).toBe(at.blocks[1]!.bottom);
    expect(at.card.bottom).toBe(at.blocks[1]!.bottom);
    // And no sliver of the card's colour shows under its corners: it's the page there.
    expect(await coloursBeside(page, 1, "under")).not.toContain(CARD);
    await shot(page, `outside-end-${String(width)}`);
  });

  test(`at ${String(width)}, before a Box outside the card that starts the email there is no card, and none between two of them`, async ({
    page,
  }) => {
    const person = await seedDesign(
      [outside("el_o1"), outside("el_o2"), text("el_hi"), outside("el_o1b"), outside("el_o2b")],
      {
        ...words,
        "el_o1bwords.text": "<p>Unsubscribe from these emails, again</p>",
        "el_o2bwords.text": "<p>Our address, again</p>",
      },
      FRAME,
    );
    await openDesigner(page, person, viewport);

    const at = await edges(page);
    // One card, around the text: its top edge under the second Box, its bottom over the third.
    expect(at.cardStarts).toBe(1);
    expect(at.cardEnds).toBe(1);
    expect(at.card.top).toBe(at.blocks[0]!.top);
    expect(at.list.top).toBe(at.blocks[0]!.top);
    // The Boxes follow each other with nothing between them.
    expect(at.blocks[1]!.top).toBe(at.blocks[0]!.bottom);
    expect(at.blocks[4]!.top).toBe(at.blocks[3]!.bottom);
    expect(at.card.bottom).toBe(at.blocks[4]!.bottom);
    expect(await coloursBeside(page, 0, "over")).not.toContain(CARD);
    expect(await coloursBeside(page, 0, "under")).not.toContain(CARD);
    expect(await coloursBeside(page, 3, "under")).not.toContain(CARD);
    expect(await coloursBeside(page, 4, "under")).not.toContain(CARD);
    await shot(page, `outside-start-${String(width)}`);
  });
}

test("on a dark page, a Box outside the card shows its name and its + on a solid ground", async ({
  page,
}) => {
  const person = await seedDesign([text("el_hi"), outside("el_o1")], words, FRAME);
  await openDesigner(page, person);

  const name = body(page).getByRole("button", { name: "Box (outside the card)", exact: true });
  await pointAtBlockOf(page, name);
  await expect(name).toBeVisible();
  const add = body(page)
    .getByRole("button", { name: /^Add a block here, at position \d+ in Box/ })
    .first();
  for (const chip of [name, add]) {
    const look = await chip.evaluate((node) => {
      const style = getComputedStyle(node);
      return { ground: style.backgroundColor, opacity: style.opacity };
    });
    // A ground of its own, not see-through: the dark page doesn't show through it.
    expect(look.ground).toMatch(/^rgb\(/);
    expect(look.ground).not.toBe("rgb(30, 41, 59)");
  }
  await expect(name.locator("xpath=ancestor::*[@data-testid='block-tab']")).toHaveCSS(
    "opacity",
    "1",
  );
  await shot(page, "outside-chrome-1280");

  // It's still how the Box is picked.
  await page.mouse.click(
    (await name.boundingBox())!.x + 8,
    (await name.boundingBox())!.y + (await name.boundingBox())!.height / 2,
  );
  await expect(name).toHaveAttribute("aria-pressed", "true");
  await shot(page, "outside-chrome-1280-selected");
});
