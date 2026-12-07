import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  card,
  openAdvanced,
  openDesigner,
  PHONE,
  properties,
  saved,
  scrollsSideways,
  seedDesign,
  selectBlock,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";

/**
 * A Button's sizing (docs/adr/0096): as wide as its label, its column or a number of pixels, as
 * tall as chosen, in the Brand's font or one of its own. The canvas draws it as it's sent: its
 * box is measured on the canvas and in the sent email and is the same. Driven with the mouse, at
 * a computer's width and a phone's.
 */

const design = [
  { id: "el_hello", type: "text" },
  { id: "el_go", type: "button", url: "https://harbour.example/booking" },
];
const words = { "el_hello.text": "<p>Hello</p>", "el_go.label": "View booking" };

interface Size {
  width: number;
  height: number;
}

const rounded = ({ width, height }: Size): Size => ({
  width: Math.round(width * 10) / 10,
  height: Math.round(height * 10) / 10,
});

/** The button's box on the canvas. */
async function onCanvas(page: Page): Promise<Size> {
  return rounded(
    await body(page)
      .getByTestId("button-face")
      .evaluate((face) => face.getBoundingClientRect()),
  );
}

/** The width the canvas draws the email's card at (narrower than the email in a narrow window). */
async function cardWidth(page: Page): Promise<number> {
  return Math.round(await card(page).evaluate((node) => node.getBoundingClientRect().width));
}

/**
 * The button's box in the sent email (the drafts compiled), laid out in a window as wide as the
 * canvas's card: its coloured cell's.
 */
async function inEmail(page: Page, person: SeededPerson): Promise<Size> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const width = await cardWidth(page);
  const sent = await page.context().newPage();
  try {
    await sent.setViewportSize({ width, height: 900 });
    await sent.setContent(html);
    return rounded(
      await sent
        .getByRole("link", { name: "View booking" })
        .evaluate((link) => link.closest("td")!.getBoundingClientRect()),
    );
  } finally {
    await sent.close();
  }
}

/** The button's box on the canvas, once it's the same in the sent email. */
async function sameAsSent(page: Page, person: SeededPerson, name: string): Promise<Size> {
  await saved(page);
  const canvas = await onCanvas(page);
  await shot(page, name);
  expect(await inEmail(page, person)).toEqual(canvas);
  return canvas;
}

const field = (page: Page, name: string): Locator =>
  properties(page).getByRole("combobox", { name, exact: true });

test("a button is as wide and as tall as chosen, and measures the same on the canvas as in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await selectBlock(page, 'Button "View booking"');

  // Nothing chosen: as wide as its label, with the usual room above and below it.
  const width = field(page, "Width");
  const height = field(page, "Height");
  await expect(width.locator("option")).toHaveText([
    "Fits its label (default)",
    "Full width",
    "Custom…",
  ]);
  await expect(width).toHaveValue("");
  await expect(height.locator("option")).toHaveText([
    "Compact",
    "Regular (default)",
    "Tall",
    "Custom…",
  ]);
  await expect(height).toHaveValue("");
  await expect(properties(page).getByLabel("Custom width")).toHaveCount(0);
  const fits = await sameAsSent(page, person, "button-1280-fits");
  expect(fits.height).toBe(35.6);

  // Full width: its column's, less the room around it.
  await selectBlock(page, 'Button "View booking"');
  await width.selectOption({ label: "Full width" });
  const full = await sameAsSent(page, person, "button-1280-full");
  // (Less the 25 px of room on each side of it.)
  expect(full).toEqual({ width: (await cardWidth(page)) - 50, height: fits.height });

  // A number of pixels, typed.
  await selectBlock(page, 'Button "View booking"');
  await width.selectOption({ label: "Custom…" });
  await properties(page).getByLabel("Custom width").fill("240");
  expect(await sameAsSent(page, person, "button-1280-custom")).toEqual({
    width: 240,
    height: fits.height,
  });

  // Taller, by name; then by its own number.
  await selectBlock(page, 'Button "View booking"');
  await height.selectOption({ label: "Tall" });
  const tall = await sameAsSent(page, person, "button-1280-tall");
  expect(tall).toEqual({ width: 240, height: fits.height + 12 });
  await selectBlock(page, 'Button "View booking"');
  await height.selectOption({ label: "Compact" });
  expect((await onCanvas(page)).height).toBe(fits.height - 8);
  await height.selectOption({ label: "Custom…" });
  await properties(page).getByLabel("Space above and below the label").fill("20");
  expect(await sameAsSent(page, person, "button-1280-custom-height")).toEqual({
    width: 240,
    height: fits.height + 20,
  });

  // Space inside, under Advanced, is the same room: it shows what Height set, side by side.
  await selectBlock(page, 'Button "View booking"');
  await openAdvanced(page);
  const inside = properties(page).getByRole("group", { name: "Space inside" });
  await expect(inside.getByLabel("Top", { exact: true })).toHaveValue("20");
  await expect(inside.getByLabel("Left", { exact: true })).toHaveValue("25");

  // A font and a weight of its own, under Advanced.
  await field(page, "Font").selectOption({ label: "Georgia" });
  await field(page, "Weight").selectOption({ label: "Bold" });
  await expect(body(page).getByTestId("button-face")).toHaveCSS("font-weight", "700");
  await sameAsSent(page, person, "button-1280-font");

  // Back to its label's width: the number goes.
  await selectBlock(page, 'Button "View booking"');
  await width.selectOption({ label: "Fits its label (default)" });
  await expect(properties(page).getByLabel("Custom width")).toHaveCount(0);
  expect((await sameAsSent(page, person, "button-1280-fits-again")).width).toBeLessThan(240);
});

test("on a phone, a button wider than the email is cut to its column, on the canvas as in the sent email", async ({
  page,
}) => {
  const person = await seedDesign([design[0]!, { ...design[1]!, style: { width: 500 } }], words);
  await openDesigner(page, person, PHONE);
  await showView(page, "Mobile");
  await body(page).scrollIntoViewIfNeeded();
  const cut = await sameAsSent(page, person, "button-390-cut");
  expect(cut.width).toBe((await cardWidth(page)) - 50);
  expect(await scrollsSideways(page)).toBe(false);

  // Its width is its own number in Properties, as stored.
  await selectBlock(page, 'Button "View booking"');
  await expect(field(page, "Width")).toHaveValue("custom");
  await expect(properties(page).getByLabel("Custom width")).toHaveValue("500");
  await shot(page, "button-390-properties");
  expect(await scrollsSideways(page)).toBe(false);
});

test("a design's full-width button stays full width", async ({ page }) => {
  const person = await seedDesign(
    [design[0]!, { ...design[1]!, style: { fullWidth: true, innerPadding: "14px 24px" } }],
    words,
  );
  await openDesigner(page, person);
  await selectBlock(page, 'Button "View booking"');
  await expect(field(page, "Width")).toHaveValue("full");
  // Its room above and below is no named height: its own number.
  await expect(field(page, "Height")).toHaveValue("custom");
  await expect(properties(page).getByLabel("Space above and below the label")).toHaveValue("14");
  expect((await sameAsSent(page, person, "button-1280-stored-full")).width).toBe(
    (await cardWidth(page)) - 50,
  );
});
