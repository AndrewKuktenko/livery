import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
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
} from "./designer-kit.ts";

/**
 * Properties names a size only when the block has exactly that size: anything else is "Custom…"
 * with its own number, which can be changed. And a picture's or a logo's size goes up to the
 * Brand's email width. Driven with the mouse, at a computer's width and a phone's.
 */

const design = [
  {
    id: "el_hello",
    type: "text",
    // Near "Large" (20) and near "Large" room (24 32), and neither.
    style: { fontSize: 24, padding: "20px 30px" },
  },
  {
    id: "el_go",
    type: "button",
    url: "https://harbour.example/booking",
    // Near "Rounded" (8).
    style: { borderRadius: 6 },
  },
  { id: "el_photo", type: "image", src: "https://livery.example/photo.png", width: 300 },
  { id: "el_mark", type: "logo", src: "https://livery.example/mark.png" },
];
const words = {
  "el_hello.text": "<p>Hello</p>",
  "el_go.label": "View booking",
  "el_photo.alt": "A photo",
};

const field = (page: Page, name: string): Locator =>
  properties(page).getByRole("combobox", { name, exact: true });

test("a size near a named one shows as Custom with its own number, and a named one by name", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);

  await selectBlock(page, /^Text "Hello/);
  await expect(field(page, "Text size")).toHaveValue("custom");
  const size = properties(page).getByLabel("Custom text size");
  await expect(size).toHaveValue("24");
  // The text is still 24 px: selecting it changed nothing.
  await expect(body(page).getByText("Hello", { exact: true })).toHaveCSS("font-size", "24px");
  await openAdvanced(page);
  await expect(field(page, "Space around")).toHaveValue("custom");
  const around = properties(page).getByRole("group", { name: "Space around" });
  await expect(around.getByLabel("Top", { exact: true })).toHaveValue("20");
  await expect(around.getByLabel("Right", { exact: true })).toHaveValue("30");
  await shot(page, "exact-1280-text-custom");

  // Its number can be changed, and a named size picked: then the name shows.
  await size.fill("25");
  await expect(body(page).getByText("Hello", { exact: true })).toHaveCSS("font-size", "25px");
  await field(page, "Text size").selectOption({ label: "Large" });
  await expect(body(page).getByText("Hello", { exact: true })).toHaveCSS("font-size", "20px");
  await expect(field(page, "Text size")).toHaveValue("20");
  await expect(properties(page).getByLabel("Custom text size")).toHaveCount(0);
  await field(page, "Space around").selectOption({ label: "Large" });
  await expect(field(page, "Space around")).toHaveValue("Large");
  await saved(page);

  await selectBlock(page, 'Button "View booking"');
  await openAdvanced(page);
  await expect(field(page, "Corners")).toHaveValue("custom");
  await expect(properties(page).getByLabel("Custom corners")).toHaveValue("6");
  await shot(page, "exact-1280-button-custom");

  // A size that is a named one, exactly, shows by its name.
  await selectBlock(page, 'Image "A photo"');
  await expect(field(page, "Size")).toHaveValue("300");
  await expect(properties(page).getByLabel("Custom size")).toHaveCount(0);
});

test("a picture's and a logo's size goes up to the Brand's email width", async ({ page }) => {
  const person = await seedDesign(design, words, { emailWidth: "800" });
  await openDesigner(page, person);

  for (const block of ['Image "A photo"', /^Logo/]) {
    await selectBlock(page, block);
    await field(page, "Size").selectOption({ label: "Custom…" });
    const size = properties(page).getByLabel("Custom size");
    await size.fill("800");
    await expect(size).not.toHaveAttribute("aria-invalid", "true");
    await size.fill("801");
    await expect(size).toHaveAttribute("aria-invalid", "true");
    await expect(properties(page).getByText("A whole number from 1 to 800")).toBeVisible();
    await size.fill("760");
    await expect(size).not.toHaveAttribute("aria-invalid", "true");
  }
  await saved(page);
  await shot(page, "size-1280-wide-brand");

  // Kept: opened again, each still has its 760.
  await page.reload();
  await selectBlock(page, 'Image "A photo"');
  await expect(properties(page).getByLabel("Custom size")).toHaveValue("760");
});

test("in a Brand 600 wide a picture's size stops at 600; on a phone it shows as set", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await selectBlock(page, 'Image "A photo"');
  await field(page, "Size").selectOption({ label: "Custom…" });
  const size = properties(page).getByLabel("Custom size");
  await size.fill("601");
  await expect(size).toHaveAttribute("aria-invalid", "true");
  await expect(properties(page).getByText("A whole number from 1 to 600")).toBeVisible();
  await shot(page, "size-1280-narrow-brand");
  await size.fill("600");
  await expect(size).not.toHaveAttribute("aria-invalid", "true");
  await saved(page);

  // On a phone (where the email is only looked at) its size reads as it is: its own number.
  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  await selectBlock(page, /^Text "Hello/);
  await selectBlock(page, 'Image "A photo"');
  await expect(field(page, "Size")).toHaveValue("custom");
  await expect(properties(page).getByLabel("Custom size")).toHaveValue("600");
  await expect(field(page, "Text size")).toHaveCount(0);
  await properties(page).getByLabel("Custom size").scrollIntoViewIfNeeded();
  await shot(page, "size-390-custom");
  expect(await scrollsSideways(page)).toBe(false);
});
