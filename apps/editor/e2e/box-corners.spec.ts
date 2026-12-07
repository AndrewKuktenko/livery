import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  DESKTOP,
  openDesigner,
  PHONE,
  properties,
  seedDesign,
  selectBlock,
  shot,
} from "./designer-kit.ts";

/**
 * A Box's rounded corners clip what it holds on the canvas, as they do in the sent email: a
 * full-width button at its top and a block with its own colour at its bottom are rounded with
 * it, while the selected block's tools, lying over the email, aren't cut off. The corners' ⓘ
 * says what classic Outlook does.
 */

const TEAL = [15, 118, 110];
const AMBER = [180, 83, 9];
const WHITE = [255, 255, 255];

const design = [
  {
    id: "el_box",
    type: "section",
    style: { backgroundColor: "#e2e8f0", borderRadius: 24 },
    children: [
      {
        id: "el_go",
        type: "button",
        url: "https://harbour.example/book",
        style: { fullWidth: true, buttonColor: "#0f766e", borderRadius: 0, padding: "0" },
      },
      { id: "el_mid", type: "text" },
      { id: "el_end", type: "text", style: { backgroundColor: "#b45309", padding: "16px" } },
    ],
  },
];
const texts = {
  "el_go.label": "Book your stay",
  "el_mid.text": "<p>Rooms are going fast this summer.</p>",
  "el_end.text": "<p>Offer ends Sunday</p>",
};

/** The colour of the pixel at `x`, `y` of `target` as the screen shows it. */
async function pixel(page: Page, target: Locator, x: number, y: number): Promise<number[]> {
  const png = (await target.screenshot({ animations: "disabled" })).toString("base64");
  return page.evaluate(
    async ([data, at]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const [x0, y0] = at;
      const px = x0 < 0 ? image.width + x0 : x0;
      const py = y0 < 0 ? image.height + y0 : y0;
      return Array.from(context.getImageData(px, py, 1, 1).data.slice(0, 3));
    },
    [png, [x, y]] as const,
  );
}

/** Whether two colours are the same, give or take a little anti-aliasing. */
function near(actual: number[], expected: number[]): boolean {
  return actual.every((channel, index) => Math.abs(channel - expected[index]!) <= 8);
}

for (const [width, viewport] of [
  [1280, DESKTOP],
  [390, PHONE],
] as const) {
  test(`at ${width} px, a Box's rounded corners round the button and the coloured block at its edges`, async ({
    page,
  }) => {
    await openDesigner(page, await seedDesign(design, texts), viewport);
    const box = body(page).getByTestId("section-box").first();
    await box.scrollIntoViewIfNeeded();
    await expect(box.getByText("Book your stay")).toBeVisible();

    // At each top corner the card shows; along the top edge, the button.
    const middle = Math.round(((await box.boundingBox())!.width / 2) | 0);
    expect(near(await pixel(page, box, 2, 2), WHITE)).toBe(true);
    expect(near(await pixel(page, box, -3, 2), WHITE)).toBe(true);
    expect(near(await pixel(page, box, middle, 2), TEAL)).toBe(true);
    // At each bottom corner the card shows; along the bottom edge, the coloured block.
    expect(near(await pixel(page, box, 2, -3), WHITE)).toBe(true);
    expect(near(await pixel(page, box, -3, -3), WHITE)).toBe(true);
    expect(near(await pixel(page, box, middle, -3), AMBER)).toBe(true);
    await shot(page, `box-corners-${width}`);

    // The button's tools, over the Box's top edge, aren't cut off by its corners (a phone
    // edits the selected block in a sheet instead).
    if (width !== 1280) return;
    await selectBlock(page, /^Button/);
    const tools = page.getByRole("toolbar", { name: /^Tools for Button/ });
    await expect(tools).toBeVisible();
    const toolsBox = (await tools.boundingBox())!;
    const boxTop = (await box.boundingBox())!.y;
    expect(toolsBox.y).toBeLessThan(boxTop);
    await shot(page, `box-corners-selected-${width}`);
  });
}

test("the Box's corners say in their ⓘ what they clip, and that classic Outlook shows them square", async ({
  page,
}) => {
  await openDesigner(page, await seedDesign(design, texts));
  await selectBlock(page, /^Box/);
  await shot(page, "box-corners-box-selected-1280");
  await expect(
    properties(page).getByRole("button", { name: "About Corners", exact: true }),
  ).toHaveAccessibleDescription(
    "Rounds the box's corners, and what's at its edges with them: a full-width button or image at its top or bottom is rounded too. Classic Outlook for Windows shows the corners square.",
  );
  // Said in the ⓘ alone, not again under the field.
  await expect(properties(page).getByText("shows these corners square")).toHaveCount(0);
});
