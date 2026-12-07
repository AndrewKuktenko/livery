import { expect, test, type Page } from "@playwright/test";
import {
  body,
  designer,
  gapBetween,
  openAdvanced,
  openDesigner,
  PHONE,
  properties,
  saved,
  scrollsSideways,
  seedDesign,
  selectBlock,
  sentEmail,
  shot,
  showView,
} from "./designer-kit.ts";

/**
 * A Text sets the space between its paragraphs (docs/adr/0089), and the canvas spaces text as
 * the sent email does: measured on both, the space between two texts and between a text's own
 * paragraphs is the same. Driven with the mouse, at a computer's width and a phone's.
 */

const design = [
  { id: "el_one", type: "text" },
  { id: "el_two", type: "text" },
  {
    id: "el_photo",
    type: "image",
    src: "https://livery.example/photo.png",
    style: { padding: "0px" },
  },
];
const words = {
  "el_one.text": "<p>First paragraph</p><p>Second paragraph</p>",
  "el_two.text": "<p>Third paragraph</p>",
  "el_photo.alt": "A photo",
};

/** The spaces between the paragraphs, on the canvas or in the sent email. */
async function gaps(scope: Parameters<typeof gapBetween>[0]) {
  return {
    inText: await gapBetween(scope, "First paragraph", "Second paragraph"),
    betweenTexts: await gapBetween(scope, "Second paragraph", "Third paragraph"),
  };
}

/** Sets the selected Text's paragraph spacing and takes its padding away, as a person does. */
async function tightWithNoPadding(page: Page): Promise<void> {
  await properties(page)
    .getByRole("combobox", { name: "Paragraph spacing", exact: true })
    .selectOption({ label: "Tight" });
  await openAdvanced(page);
  await properties(page)
    .getByRole("combobox", { name: "Space around", exact: true })
    .selectOption({ label: "None" });
}

test("Standard paragraphs are spaced on the canvas as in the sent email; Tight with no padding makes two texts touch, on both", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);

  // Standard: 13 px above and below every paragraph, the first and last included, inside each
  // text's 10 px of padding.
  const standard = await gaps(body(page));
  expect(standard).toEqual({ inText: 13, betweenTexts: 46 });
  await shot(page, "paragraphs-1280-standard-canvas");
  const sentStandard = await gaps(await sentEmail(page, "Third paragraph"));
  expect(sentStandard).toEqual(standard);
  await shot(page, "paragraphs-1280-standard-inbox");
  await showView(page, "Desktop");

  // Opened for editing, a text's lines stay where they were (its editor's own row, Insert
  // personal info, comes under them).
  const lines = async () => [
    (await body(page).getByText("First paragraph", { exact: true }).boundingBox())!.y,
    (await body(page).getByText("Second paragraph", { exact: true }).boundingBox())!.y,
  ];
  const before = await lines();
  await selectBlock(page, /^Text "First paragraph/);
  await expect(designer(page).getByRole("textbox", { name: "Text", exact: true })).toBeVisible();
  expect(await lines()).toEqual(before);

  // The setting, with what it does behind its "i".
  const spacing = properties(page).getByRole("combobox", { name: "Paragraph spacing" });
  await expect(spacing.locator("option")).toHaveText(["Standard", "Tight", "Roomy", "Custom…"]);
  await expect(spacing).toHaveValue("");
  await expect(
    properties(page).getByRole("button", { name: "About Paragraph spacing" }),
  ).toHaveAccessibleDescription(
    "The space between paragraphs. Standard also adds a little above the first and below the last. Tight and Roomy don't, so this text's Space around (under Advanced) is all the space around it.",
  );

  // Roomy: 20 px between its paragraphs.
  await spacing.selectOption({ label: "Roomy" });
  await expect.poll(async () => (await gaps(body(page))).inText).toBe(20);
  // A number of its own, in pixels.
  await spacing.selectOption({ label: "Custom…" });
  const own = properties(page).getByRole("textbox", { name: "Custom paragraph spacing" });
  await own.fill("31");
  await own.press("Tab");
  await expect.poll(async () => (await gaps(body(page))).inText).toBe(31);

  // Tight with no padding, on both texts: they touch.
  await spacing.selectOption({ label: "Tight" });
  await tightWithNoPadding(page);
  await selectBlock(page, /^Text "Third paragraph/);
  await tightWithNoPadding(page);
  const tight = { inText: 6, betweenTexts: 0 };
  await expect.poll(async () => gaps(body(page))).toEqual(tight);
  // The image under them has no padding either: the last text touches it.
  await selectBlock(page, /^Image/);
  await expect.poll(async () => gaps(body(page))).toEqual(tight);
  const lastLine = (await body(page).getByText("Third paragraph", { exact: true }).boundingBox())!;
  const picture = (await body(page).locator('li[aria-label^="Image"]').boundingBox())!;
  expect(Math.round(picture.y - (lastLine.y + lastLine.height))).toBe(0);
  await saved(page);
  await shot(page, "paragraphs-1280-tight-canvas");

  const sent = await sentEmail(page, "Third paragraph");
  expect(await gaps(sent)).toEqual(tight);
  await shot(page, "paragraphs-1280-tight-inbox");

  // On a phone, the same spaces on the canvas and in the sent email.
  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  expect(await gaps(body(page))).toEqual(tight);
  expect(await scrollsSideways(page)).toBe(false);
  await body(page).scrollIntoViewIfNeeded();
  await shot(page, "paragraphs-390-tight-canvas");
  expect(await gaps(await sentEmail(page, "Third paragraph"))).toEqual(tight);
  await shot(page, "paragraphs-390-tight-inbox");
});

test("on a phone, Standard paragraphs are spaced on the canvas as in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person, PHONE);
  await showView(page, "Mobile");
  const standard = await gaps(body(page));
  expect(standard).toEqual({ inText: 13, betweenTexts: 46 });
  await body(page).scrollIntoViewIfNeeded();
  await shot(page, "paragraphs-390-standard-canvas");
  expect(await gaps(await sentEmail(page, "Third paragraph"))).toEqual(standard);
  expect(await scrollsSideways(page)).toBe(false);
});
