import { expect, test, type Page } from "@playwright/test";
import {
  body,
  card,
  designer,
  drag,
  openAdvanced,
  DESKTOP,
  openDesigner,
  paletteItem,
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
import { mouseClick, openColour } from "./ui.ts";

/**
 * A Box holds Columns, and Columns have a row look (docs/adr/0091): columns are dragged into a
 * Box, a row gets one background behind all its columns with corners, a border and space, and
 * the canvas draws both as the sent email has them. Driven with the mouse, at a computer's width
 * and a phone's.
 */

const SKY = "#e0f2fe";
const SKY_RGB = "rgb(224, 242, 254)";

const table = [
  {
    id: "el_box",
    type: "section",
    style: {
      backgroundColor: SKY,
      borderRadius: 12,
      borderColor: "#0369a1",
      borderWidth: 1,
      padding: "16px",
      margin: 20,
    },
    children: [{ id: "el_title", type: "text" }],
  },
  {
    id: "el_row",
    type: "columns",
    children: [[{ id: "el_left", type: "text" }], [{ id: "el_right", type: "text" }]],
  },
  {
    id: "el_other",
    type: "columns",
    widths: [30, 70],
    children: [[{ id: "el_a", type: "text" }], []],
  },
];
const words = {
  "el_title.text": "<p>Your stay</p>",
  "el_left.text": "<p>Check-in</p>",
  "el_right.text": "<p>Friday</p>",
  "el_a.text": "<p>Elsewhere</p>",
};

/** The blocks right in the Box, by name. */
function inBox(page: Page) {
  return body(page)
    .getByRole("list", { name: "Box", exact: true })
    .locator(":scope > li[aria-label]");
}

/**
 * Whether `text`, in the sent email, is on the Box's colour. The Inbox view shows the email it
 * has, then compiles the drafts just saved and swaps it in: what's read from it is polled until
 * it's the new one (a read caught while the frame is swapped answers nothing).
 */
async function onSky(
  sent: Awaited<ReturnType<typeof sentEmail>>,
  text: string,
): Promise<boolean | undefined> {
  return sent
    .getByText(text)
    .first()
    .evaluate((element, colour) => element.closest(`[style*="${colour}"]`) !== null, SKY)
    .catch(() => undefined);
}

test("Columns are dragged into a Box, from the palette and from the email, and show in it on the canvas and in the sent email; Columns in Columns are still refused", async ({
  page,
}) => {
  const person = await seedDesign(table, words);
  await openDesigner(page, person);
  const box = body(page).getByRole("list", { name: "Box", exact: true });

  // New Columns, from the palette, into the Box.
  await drag(page, paletteItem(page, "Columns"), box, "end");
  await expect(inBox(page)).toHaveCount(2);
  await expect(inBox(page).nth(1)).toHaveAttribute("aria-label", "2 columns");
  await expect(said(page, "wasn't added")).toHaveCount(0);

  // The Columns already in the email, with what they hold.
  const row = body(page).locator('li[data-element="el_row"]');
  await row.hover();
  await drag(page, row.getByRole("button", { name: "Move 2 columns" }).first(), box, "end");
  await expect(inBox(page)).toHaveCount(3);
  await expect(box.locator('li[data-element="el_row"]')).toContainText("Check-in");
  await expect(said(page, "wasn't moved")).toHaveCount(0);

  // Columns can't go into a column: said while dragged over it, and again once dropped.
  const other = body(page).locator('li[data-element="el_other"]');
  await other.hover();
  await drag(
    page,
    other.getByRole("button", { name: "Move 2 columns (30/70)" }),
    box.getByRole("list", { name: "Column 2 of 2 columns" }).last(),
    "hold",
  );
  await expect(page.getByTestId("drag-refused")).toHaveText(
    "Columns can't go inside other columns",
  );
  await page.mouse.up();
  await expect(said(page, "wasn't moved")).toHaveText(
    "2 columns (30/70) wasn't moved: Columns can't go inside other columns.",
  );
  await expect(inBox(page)).toHaveCount(3);

  // A "+" in the Box offers Columns, and no Box; one in a column offers neither, and says why.
  await inBox(page).first().hover();
  await mouseClick(
    page,
    body(page).getByRole("button", { name: "Add a block here, at position 1 in Box" }),
  );
  const menu = designer(page).getByRole("menu", { name: "Add a block here" });
  await expect(menu.getByRole("menuitem", { name: "Columns", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toContainText(
    "A box can't go inside another box",
  );
  await page.keyboard.press("Escape");
  const left = box.locator('li[data-element="el_left"]');
  await left.hover();
  await mouseClick(
    page,
    box
      .getByRole("button", {
        name: "Add a block here, at position 1 in Column 1 of 2 columns",
      })
      .last(),
  );
  await expect(menu.getByRole("menuitem", { name: /^Columns/ })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: /^Columns/ })).toContainText(
    "Columns can't go inside other columns",
  );
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toContainText(
    "A box can't go inside columns",
  );
  await page.keyboard.press("Escape");

  // The canvas: the Box's colour, border and corners around all its rows, inset by its margin.
  const frame = body(page).getByTestId("section-box");
  await expect(frame).toHaveCSS("background-color", SKY_RGB);
  await expect(frame).toHaveCSS("border-top-left-radius", "12px");
  await expect(frame).toHaveCSS("border-top-width", "1px");
  await expect(frame).toHaveCSS("margin-right", "20px");
  await expect(frame.getByTestId("columns-row")).toHaveCount(2);
  await saved(page);
  await page.mouse.move(0, 0);
  await shot(page, "columns-in-box-1280-canvas");

  // The sent email: the Box's title and its columns are on its colour; the other columns aren't.
  let sent = await sentEmail(page, "Check-in");
  await expect.poll(() => onSky(sent, "Your stay")).toBe(true);
  await expect.poll(() => onSky(sent, "Check-in")).toBe(true);
  await expect.poll(() => onSky(sent, "Friday")).toBe(true);
  await expect.poll(() => onSky(sent, "Elsewhere")).toBe(false);
  await shot(page, "columns-in-box-1280-inbox");

  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  await expect(frame).toHaveCSS("background-color", SKY_RGB);
  await expect(frame.getByTestId("columns-row")).toHaveCount(2);
  expect(await scrollsSideways(page)).toBe(false);
  await frame.scrollIntoViewIfNeeded();
  await shot(page, "columns-in-box-390-canvas");
  sent = await sentEmail(page, "Check-in");
  await expect.poll(() => onSky(sent, "Check-in")).toBe(true);
  await shot(page, "columns-in-box-390-inbox");
});

const AMBER = "#fef3c7";
const AMBER_RGB = "rgb(254, 243, 199)";

test("Columns get a row look: one background behind all the columns, corners, a border and space, on the canvas and in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      {
        id: "el_row",
        type: "columns",
        children: [[{ id: "el_left", type: "text" }], [{ id: "el_right", type: "text" }]],
      },
    ],
    {
      "el_left.text": "<p>Two nights in a sea-view room, with breakfast for two each morning.</p>",
      "el_right.text": "<p>$375</p>",
    },
  );
  await openDesigner(page, person);
  await selectBlock(page, "2 columns");
  const panel = properties(page);

  // The row's background, and each column's own, are told apart behind their "i".
  await expect(
    panel.getByRole("button", { name: "About Row background", exact: true }),
  ).toHaveAccessibleDescription(
    "One colour behind all the columns, so a shorter column leaves no gap. To fill each column on its own, use Column background, under Advanced.",
  );
  await openColour(panel, "Row background");
  await panel.getByLabel("Row background", { exact: true }).fill(AMBER);
  await openAdvanced(page);
  await expect(
    panel.getByRole("button", { name: "About Column background" }),
  ).toHaveAccessibleDescription(
    "Fills each column on its own, so a shorter column ends early. For one even colour behind all the columns, use Row background.",
  );
  await panel.getByLabel("Row corners", { exact: true }).selectOption({ label: "Rounded" });
  await expect(
    panel.getByRole("button", { name: "About Row corners", exact: true }),
  ).toHaveAccessibleDescription(
    "Rounds the row's corners. Classic Outlook for Windows shows them square.",
  );
  // A border's colour shows once there's a border.
  await panel.getByLabel("Row border", { exact: true }).selectOption({ label: "Medium" });
  await openColour(panel, "Row border colour");
  await panel.getByLabel("Row border colour", { exact: true }).fill("#b45309");
  await panel
    .getByRole("combobox", { name: "Space inside the row", exact: true })
    .selectOption({ label: "Small" });
  await panel
    .getByLabel("Space at the row's sides", { exact: true })
    .selectOption({ label: "Medium" });
  // No equal-height switch: the row's background is what evens the columns.
  await expect(panel.getByText(/equal height/i)).toHaveCount(0);

  // The canvas: one frame behind both columns, inset by its margin, the card at its sides.
  const row = body(page).getByTestId("columns-row");
  await expect(row).toHaveCSS("background-color", AMBER_RGB);
  await expect(row).toHaveCSS("border-top-left-radius", "8px");
  await expect(row).toHaveCSS("border-top-width", "2px");
  await expect(row).toHaveCSS("border-top-color", "rgb(180, 83, 9)");
  await expect(row).toHaveCSS("padding-top", "8px");
  await expect(row).toHaveCSS("margin-right", "20px");
  // The shorter column is on the row's colour all the way down.
  const frame = (await row.boundingBox())!;
  const short = (await body(page)
    .getByRole("list", { name: "Column 2 of 2 columns" })
    .boundingBox())!;
  expect(short.y).toBeGreaterThanOrEqual(frame.y);
  expect(short.x + short.width).toBeLessThanOrEqual(frame.x + frame.width);
  await saved(page);
  await page.mouse.move(0, 0);
  await shot(page, "row-look-1280-canvas");

  // The sent email: both columns in one rounded, bordered section of that colour.
  const framed = async (text: string) =>
    sent
      .getByText(text)
      .first()
      .evaluate(
        (element, colour) =>
          element.closest(`[style*="${colour}"][style*="border-radius:8px"]`) !== null,
        AMBER,
      )
      .catch(() => undefined);
  let sent = await sentEmail(page, "$375");
  await expect.poll(() => framed("$375")).toBe(true);
  await expect.poll(() => framed("Two nights in a sea-view room")).toBe(true);
  await expect(sent.locator('[style*="2px solid #b45309"]').first()).toBeAttached();
  await shot(page, "row-look-1280-inbox");

  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  await expect(row).toHaveCSS("background-color", AMBER_RGB);
  await expect(row).toHaveCSS("border-top-left-radius", "8px");
  expect(await scrollsSideways(page)).toBe(false);
  await row.scrollIntoViewIfNeeded();
  await shot(page, "row-look-390-canvas");
  // A phone changes an email's words, not its look: selected there, the row has no Properties
  // over the email, and nothing scrolls sideways.
  await selectBlock(page, "2 columns");
  await expect(panel).toBeHidden();
  expect(await scrollsSideways(page)).toBe(false);
  sent = await sentEmail(page, "$375");
  await expect.poll(() => framed("$375")).toBe(true);
  await shot(page, "row-look-390-inbox");
});

test("Columns in a Box have a row background and padding only, drawn as a stripe across the Box; a Box with a picture and columns has no side margin", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      {
        id: "el_box",
        type: "section",
        style: { backgroundColor: SKY, padding: "16px", margin: 20, borderRadius: 12 },
        children: [
          {
            id: "el_head",
            type: "columns",
            children: [[{ id: "el_what", type: "text" }], [{ id: "el_cost", type: "text" }]],
          },
          {
            id: "el_line",
            type: "columns",
            children: [[{ id: "el_room", type: "text" }], [{ id: "el_rate", type: "text" }]],
          },
        ],
      },
    ],
    {
      "el_what.text": "<p>Night</p>",
      "el_cost.text": "<p>Rate</p>",
      "el_room.text": "<p>Friday</p>",
      "el_rate.text": "<p>$180</p>",
    },
  );
  await openDesigner(page, person);
  const panel = properties(page);
  const head = body(page).locator('li[data-element="el_head"]');
  await mouseClick(page, head.getByRole("button", { name: "2 columns", exact: true }).first());

  // In a Box, the Box is the frame: the row has its colour and padding, and says why no more.
  await expect(
    panel.getByText(
      "This row is in a box: the box sets its corners, its border and the space at its sides.",
    ),
  ).toBeVisible();
  await expect(panel.getByLabel("Row background image", { exact: true })).toHaveCount(0);
  await openAdvanced(page);
  await expect(panel.getByLabel("Row corners", { exact: true })).toHaveCount(0);
  await expect(panel.getByLabel("Row border", { exact: true })).toHaveCount(0);
  await expect(panel.getByLabel("Space at the row's sides", { exact: true })).toHaveCount(0);
  await expect(
    panel.getByRole("combobox", { name: "Space inside the row", exact: true }),
  ).toBeVisible();
  await openColour(panel, "Row background");
  await panel.getByLabel("Row background", { exact: true }).fill(AMBER);

  // The canvas: a stripe from one edge of the Box to the other, over the Box's side padding.
  const stripe = head.getByTestId("columns-row");
  await expect(stripe).toHaveCSS("background-color", AMBER_RGB);
  const frame = body(page).getByTestId("section-box");
  await expect
    .poll(async () => {
      const outer = (await frame.boundingBox())!;
      const inner = (await stripe.boundingBox())!;
      return [Math.round(inner.x - outer.x), Math.round(inner.width - outer.width)];
    })
    .toEqual([0, 0]);
  await saved(page);
  await page.mouse.move(0, 0);
  await shot(page, "row-in-box-1280-canvas");

  // The sent email: the header row is on its own colour, the next on the Box's.
  const colourOf = async (text: string) =>
    sent
      .getByText(text)
      .first()
      .evaluate(
        (element, colours) => {
          const on = element.closest<HTMLElement>(colours.map((c) => `[style*="${c}"]`).join(","));
          return colours.find((colour) => on?.getAttribute("style")?.includes(colour));
        },
        [AMBER, SKY],
      )
      .catch(() => undefined);
  let sent = await sentEmail(page, "$180");
  expect(await colourOf("Night")).toBe(AMBER);
  expect(await colourOf("$180")).toBe(SKY);
  await shot(page, "row-in-box-1280-inbox");

  await page.setViewportSize(PHONE);
  await showView(page, "Mobile");
  await expect(stripe).toHaveCSS("background-color", AMBER_RGB);
  expect(await scrollsSideways(page)).toBe(false);
  await frame.scrollIntoViewIfNeeded();
  await shot(page, "row-in-box-390-canvas");
  sent = await sentEmail(page, "$180");
  await expect.poll(() => colourOf("Night")).toBe(AMBER);
  await page.setViewportSize(DESKTOP);
  await showView(page, "Desktop");

  // A Box with a picture and columns inside runs from edge to edge: no side margin to set.
  await selectBlock(page, "Box");
  await openAdvanced(page);
  await expect(panel.getByLabel("Space at the sides", { exact: true })).toBeVisible();
  await panel
    .getByRole("combobox", { name: "Background image" })
    .selectOption({ label: "Another image" });
  await expect(panel.getByLabel("Space at the sides", { exact: true })).toHaveCount(0);
  await expect(
    panel.getByRole("button", { name: "About Background image", exact: true }),
  ).toHaveAccessibleDescription(
    /a background image runs from edge to edge of the email, so the box has no space at its sides then\./,
  );
  await expect(frame).toHaveCSS("margin-right", "0px");
});

test("a Box given a colour at the top or bottom of the email reaches the card's edge there, on the canvas and in the sent email (docs/adr/0110)", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      {
        id: "el_head",
        type: "section",
        style: { padding: "24px 32px" },
        children: [{ id: "el_name", type: "text" }],
      },
      { id: "el_mid", type: "text" },
      {
        id: "el_foot",
        type: "section",
        style: { backgroundColor: "#f5eee6", padding: "24px 32px" },
        children: [{ id: "el_legal", type: "text" }],
      },
    ],
    {
      "el_name.text": "<p>Stayline</p>",
      "el_mid.text": "<p>Your stay is booked</p>",
      "el_legal.text": "<p>Stayline Ltd</p>",
    },
    { cardRadius: "16" },
  );
  await openDesigner(page, person);
  const boxes = body(page).getByTestId("section-box");
  // The card's round corners are drawn over the band at its bottom, as the email clips it.
  const corners = card(page).getByTestId("card-corner");
  await expect(corners).toHaveCount(2);
  /** How far the first Box is below the card's top, and the last above its bottom, on the canvas. */
  const canvasGaps = async () => {
    const cardBox = (await card(page).boundingBox())!;
    const head = (await boxes.first().boundingBox())!;
    const foot = (await boxes.last().boundingBox())!;
    return {
      top: Math.round(head.y - cardBox.y),
      bottom: Math.round(cardBox.y + cardBox.height - (foot.y + foot.height)),
    };
  };
  // A Box with no colour of its own sits inside the card's padding; the coloured one reaches.
  expect(await canvasGaps()).toEqual({ top: 20, bottom: 0 });

  // Given a colour by hand, the Box at the top reaches the card's top edge.
  await selectBlock(page, "Box");
  const panel = properties(page);
  await openColour(panel, "Background colour");
  await panel.getByLabel("Background colour", { exact: true }).fill("#445559");
  await expect(boxes.first()).toHaveCSS("background-color", "rgb(68, 85, 89)");
  await expect.poll(canvasGaps).toEqual({ top: 0, bottom: 0 });
  await expect(corners).toHaveCount(4);
  await shot(page, "bands-1280-canvas");
  await saved(page);

  // The sent email: the bands' colours start at the card's top and end at its bottom.
  const sent = await sentEmail(page, "Stayline Ltd");
  const sections = sent.locator('div[style*="max-width"]');
  const band = (colour: string) => sent.locator(`td[style*="background-color:${colour}"]`);
  const edges = async () => {
    const [first, last, head, foot] = await Promise.all(
      [sections.first(), sections.last(), band("#445559"), band("#f5eee6")].map((at) =>
        at.boundingBox(),
      ),
    );
    return {
      top: Math.round(head!.y - first!.y),
      bottom: Math.round(last!.y + last!.height - (foot!.y + foot!.height)),
    };
  };
  await expect.poll(edges).toEqual({ top: 0, bottom: 0 });
  await shot(page, "bands-1280-inbox");
});
