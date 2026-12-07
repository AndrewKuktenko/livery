import { expect, test } from "@playwright/test";
import {
  body,
  card,
  designer,
  drag,
  openDesigner,
  PHONE,
  properties,
  said,
  saved,
  scrollsSideways,
  seedDesign,
  selectBlock,
  sentEmail,
  shot,
  showView,
} from "./designer-kit.ts";
import { mouseClick } from "./ui.ts";

/**
 * The canvas draws the card as the email has it (docs/adr/0088, docs/adr/0090): at the email's
 * width, with its corners, border and padding, and the page above and below it; and a Box
 * switched to "Outside the card" sits on the page, the card ending above it and starting again
 * below it. Driven with the mouse, at a computer's width and a phone's.
 */

/** A cream card on a slate page, wide, rounded, outlined in teal and floating. */
const FRAME = {
  backgroundColor: "#1e293b",
  cardColor: "#fdf6ec",
  emailWidth: "700",
  cardRadius: "16",
  cardBorderWidth: "2",
  cardBorderColor: "#0f766e",
  cardPadding: "32",
  cardMargin: "24",
};
const CARD = "rgb(253, 246, 236)";
const PAGE = "rgb(30, 41, 59)";
const TEAL = "rgb(15, 118, 110)";

const letter = [
  { id: "el_hi", type: "text" },
  {
    id: "el_foot",
    type: "section",
    children: [{ id: "el_unsub", type: "text", style: { align: "center", fontSize: 12 } }],
  },
  { id: "el_if", type: "conditional", condition: { variable: "discount" }, children: [] },
];
const words = {
  "el_hi.text": "<p>Thanks for booking with us.</p>",
  "el_unsub.text": "<p>Unsubscribe from these emails</p>",
};

test("the canvas draws the card at the email's width, with its corners, border and padding and the page above and below it, as the sent email has them", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_hi", type: "text" }], words, FRAME);
  await openDesigner(page, person);

  await expect(card(page)).toHaveCSS("max-width", "700px");
  await expect(card(page)).toHaveCSS("background-color", CARD);
  await expect(card(page)).toHaveCSS("border-top-left-radius", "16px");
  await expect(card(page)).toHaveCSS("border-bottom-right-radius", "16px");
  await expect(card(page)).toHaveCSS("border-top-width", "2px");
  await expect(card(page)).toHaveCSS("border-left-color", TEAL);
  await expect(card(page)).toHaveCSS("padding-top", "32px");
  await expect(card(page)).toHaveCSS("padding-bottom", "32px");
  // The page shows above and below the card.
  await expect(card(page)).toHaveCSS("margin-top", "24px");
  await expect(card(page)).toHaveCSS("margin-bottom", "24px");
  await expect(card(page).locator("..")).toHaveCSS("background-color", PAGE);
  await shot(page, "card-frame-1280-canvas");

  const sent = await sentEmail(page, "Thanks for booking with us.");
  const section = sent.locator('div[style*="border-radius:16px"]').first();
  await expect(section).toHaveCSS("max-width", "700px");
  await expect(sent.locator('[style*="2px solid #0f766e"]').first()).toBeAttached();
  await shot(page, "card-frame-1280-inbox");

  // On a phone the canvas is the phone's own width, with the same frame, and nothing runs off it.
  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  expect((await card(page).boundingBox())!.width).toBeLessThan(PHONE.width);
  await expect(card(page)).toHaveCSS("border-top-left-radius", "16px");
  await expect(card(page)).toHaveCSS("border-top-width", "2px");
  await expect(card(page)).toHaveCSS("padding-top", "32px");
  expect(await scrollsSideways(page)).toBe(false);
  await card(page).scrollIntoViewIfNeeded();
  await shot(page, "card-frame-390-canvas");
  await sentEmail(page, "Thanks for booking with us.");
  expect(await scrollsSideways(page)).toBe(false);
  await shot(page, "card-frame-390-inbox");
});

test("a Box switched to Outside the card sits on the page under the card, on the canvas and in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(letter, words, FRAME);
  await openDesigner(page, person);

  // The switch is a top-level Box's, with what it does behind its "i".
  await selectBlock(page, "Box");
  const outside = properties(page).getByRole("checkbox", { name: "Outside the card" });
  await expect(outside).not.toBeChecked();
  await expect(
    properties(page).getByRole("button", { name: "About Outside the card" }),
  ).toHaveAccessibleDescription(
    "Shows this box on the page background instead of on the card. The card ends above it and starts again below it: use it for a line under the card, such as an unsubscribe link, or for a header above it.",
  );
  await mouseClick(page, outside);
  await expect(outside).toBeChecked();

  // It's named for where it is, so it's found again.
  const box = body(page).locator(':scope > li[aria-label="Box (outside the card)"]');
  await expect(box).toBeVisible();
  // On the page, as wide as the card, whose bottom edge is drawn above it: corners and border.
  await expect(box).toHaveCSS("background-color", PAGE);
  const cardBox = (await card(page).boundingBox())!;
  const boxBox = (await box.boundingBox())!;
  expect(Math.abs(boxBox.x - cardBox.x)).toBeLessThan(1);
  expect(Math.abs(boxBox.width - cardBox.width)).toBeLessThan(1);
  const edge = body(page).getByTestId("card-end");
  await expect(edge).toHaveCount(1);
  await expect(edge).toHaveCSS("background-color", CARD);
  await expect(edge).toHaveCSS("border-bottom-width", "2px");
  await expect(edge).toHaveCSS("border-bottom-left-radius", "16px");
  await expect(edge).toHaveCSS("height", "32px");
  const edgeBox = (await edge.boundingBox())!;
  expect(edgeBox.y + edgeBox.height).toBeLessThanOrEqual(boxBox.y + 0.5);
  // A conditional block follows it: the card starts again below, with its top edge.
  await expect(body(page).getByTestId("card-start")).toHaveCount(1);
  await expect(body(page).getByTestId("card-start")).toHaveCSS("border-top-left-radius", "16px");
  await saved(page);
  await shot(page, "outside-box-1280-canvas");

  // The sent email: the text above is on the card, the Box's isn't.
  const onCard = (text: string) =>
    sent
      .getByText(text)
      .first()
      .evaluate((element) => element.closest('[style*="#fdf6ec"]') !== null);
  let sent = await sentEmail(page, "Unsubscribe from these emails");
  expect(await onCard("Thanks for booking with us.")).toBe(true);
  expect(await onCard("Unsubscribe from these emails")).toBe(false);
  await shot(page, "outside-box-1280-inbox");

  // The same on a phone.
  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  await expect(box).toHaveCSS("background-color", PAGE);
  await expect(body(page).getByTestId("card-end")).toHaveCSS("border-bottom-left-radius", "16px");
  expect(await scrollsSideways(page)).toBe(false);
  await box.scrollIntoViewIfNeeded();
  await shot(page, "outside-box-390-canvas");
  sent = await sentEmail(page, "Unsubscribe from these emails");
  expect(await onCard("Unsubscribe from these emails")).toBe(false);
  await shot(page, "outside-box-390-inbox");
});

test("a Box outside the card is dragged above the card as its header, and into a conditional block, where it's on the card again", async ({
  page,
}) => {
  const person = await seedDesign(
    letter.map((element) => (element.id === "el_foot" ? { ...element, outside: true } : element)),
    words,
    FRAME,
  );
  await openDesigner(page, person);
  const top = body(page).locator(":scope > li[aria-label]");
  await expect(top).toHaveCount(3);

  // The email is one list: the Box is dragged across the card, to its top.
  await selectBlock(page, "Box (outside the card)");
  await drag(
    page,
    body(page).getByRole("button", { name: "Move Box (outside the card)" }),
    top.first(),
    "middle",
  );
  await expect(top.first()).toHaveAttribute("aria-label", "Box (outside the card)");
  // It starts the email: no card above it, and the card's top edge right below it.
  await expect(card(page)).toHaveCSS("padding-top", "0px");
  await expect(card(page)).toHaveCSS("border-top-width", "0px");
  await expect(body(page).getByTestId("card-end")).toHaveCount(0);
  await expect(body(page).getByTestId("card-start")).toHaveCount(1);
  await shot(page, "outside-box-1280-header");

  // A "+" beside it still adds a block there, on the card.
  await top.nth(1).hover();
  await mouseClick(
    page,
    body(page).getByRole("button", { name: "Add a block here, at position 2 in the email" }),
  );
  await mouseClick(
    page,
    designer(page)
      .getByRole("menu", { name: "Add a block here" })
      .getByRole("menuitem", { name: "Divider" }),
  );
  await expect(top).toHaveCount(4);
  await expect(top.nth(1)).toHaveAttribute("aria-label", "Divider");

  // Into a conditional block, where no Box can be outside the card: it's on the card again,
  // and the design is saved, with nothing refused.
  await drag(
    page,
    body(page).getByRole("button", { name: "Move Box (outside the card)" }),
    body(page).getByRole("list", { name: /^Shown if / }),
    "end",
  );
  await expect(
    body(page)
      .getByRole("list", { name: /^Shown if / })
      .locator("> li[aria-label]"),
  ).toHaveAttribute("aria-label", "Box");
  await expect(said(page, "wasn't moved")).toHaveCount(0);
  await expect(body(page).getByTestId("card-start")).toHaveCount(0);
  await expect(card(page)).toHaveCSS("padding-top", "32px");
  await saved(page);
  // The switch isn't offered there.
  await selectBlock(page, "Box");
  await expect(properties(page).getByRole("checkbox", { name: "Outside the card" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});
