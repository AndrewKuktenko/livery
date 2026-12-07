import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * Help that isn't needed to act sits behind a small "i" beside its subject, and the designer never
 * shows a place a block can't go as one it can: driven with the real mouse, keyboard and a finger.
 */

const SHOTS = process.env.LIVERY_E2E_SHOTS;
const template = "booking.confirmed";
const booking = {
  template,
  schema: {
    type: "object",
    properties: { guest: { type: "object", properties: { firstName: { type: "string" } } } },
  },
  sample: { guest: { firstName: "Ada" } },
  slots: { subject: "Your booking", body: "<p>Hello {{ guest.firstName }}</p>" },
};

test.use({ viewport: { width: 1280, height: 1100 } });

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function seedDesign(
  person: SeededPerson,
  elements: object[],
  texts: Record<string, string> = {},
): Promise<void> {
  const workspace = person.workspaces.Stayline!;
  await asPerson(person, workspace, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await asPerson(person, workspace, "PUT", `/v1/templates/${template}/slots/${slot}/en-US`, {
      value,
    });
  }
}

async function open(page: Page, elements?: object[], texts?: Record<string, string>) {
  const person = await seedPerson({ Stayline: booking });
  if (elements) await seedDesign(person, elements, texts);
  await signIn(page, person);
  await openTemplateNamed(page, template);
  await expect(body(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page) {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function palette(page: Page) {
  return designer(page).getByRole("region", { name: "Blocks" });
}

const ADD_TIP =
  "Click a block to add it after the selected one, or drag it into the email. The + adds one exactly where you click it.";

/** Presses on `source`, moves over `target` and stays there, the mouse still down. */
async function dragOver(page: Page, source: Locator, target: Locator): Promise<void> {
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(150);
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("Nothing to drag from or to");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.move(to.x + to.width / 2 + 2, to.y + to.height / 2 + 2, { steps: 2 });
}

test("the Blocks help opens on hover and on keyboard focus, and Escape closes it", async ({
  page,
}) => {
  await open(page);
  const about = palette(page).getByRole("button", { name: "About Blocks" });
  const tip = page.getByRole("tooltip").filter({ hasText: "Click a block to add it" });
  // Nothing explains itself on the page until it's asked for.
  await expect(tip).toBeHidden();
  await expect(about).toHaveAccessibleDescription(ADD_TIP);

  const box = (await about.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(ADD_TIP);
  await shot(page, "after-palette-blocks-tip");
  await page.mouse.move(box.x + 400, box.y + 300);
  await expect(tip).toBeHidden();

  await about.focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(about).toBeFocused();

  // A click keeps it open with the pointer away, until a press elsewhere.
  await mouseClick(page, about);
  await page.mouse.move(box.x + 400, box.y + 300);
  await expect(tip).toBeVisible();
  await page.mouse.click(box.x + 400, box.y + 300);
  await expect(tip).toBeHidden();
});

/** New email's dialog, opened with the mouse: its Name has help, and Start from has help with a link. */
async function newEmailDialog(page: Page) {
  const person = await seedPerson({ Stayline: booking });
  await signIn(page, person);
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const dialog = page.getByRole("dialog", { name: "New email" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio").first()).toBeVisible();
  return dialog;
}

async function hover(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

const NAME_TIP = "Only your team sees it. Rename it any time.";

test("in a dialog, Escape closes the dialog while help is only hovered, and only the help once it was pressed open", async ({
  page,
}) => {
  const dialog = await newEmailDialog(page);
  const about = dialog.getByRole("button", { name: "About Name" });
  const tip = page.getByRole("tooltip").filter({ hasText: NAME_TIP });
  // The field keeps its help as its description, though it's behind the i now.
  await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveAccessibleDescription(NAME_TIP);

  // Pressed open: Escape is the help's.
  await mouseClick(page, about);
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(dialog).toBeVisible();

  // Reached with the keyboard: the same.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(about).toBeFocused();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await expect(dialog).toBeVisible();

  // Only hovered, the focus in the field: Escape closes the dialog, as it does anywhere in it.
  await mouseClick(page, dialog.getByRole("textbox", { name: "Name" }));
  await hover(page, about);
  await expect(tip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(tip).toBeHidden();
});

test("the help's words can be selected with the mouse: a press inside it doesn't close it", async ({
  page,
}) => {
  const dialog = await newEmailDialog(page);
  const about = dialog.getByRole("button", { name: "About Name" });
  const tip = page.getByRole("tooltip").filter({ hasText: NAME_TIP });
  for (const opened of ["hover", "focus"] as const) {
    if (opened === "hover") await hover(page, about);
    else await about.focus();
    await expect(tip).toBeVisible();
    const box = (await tip.boundingBox())!;
    await page.mouse.move(box.x + 14, box.y + box.height / 2, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 14, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(tip).toBeVisible();
    expect(await page.evaluate(() => String(getSelection()))).toContain("your team");
    // The pointer away: it stays, until a press elsewhere.
    await page.mouse.move(box.x + box.width + 200, box.y + box.height + 150, { steps: 4 });
    await page.waitForTimeout(250);
    await expect(tip).toBeVisible();
    await mouseClick(page, dialog.getByRole("heading", { name: "New email" }));
    await expect(tip).toBeHidden();
    await expect(dialog).toBeVisible();
  }
});

test("help with a link in it is a group the keyboard goes into, and closes when the focus leaves it", async ({
  page,
}) => {
  const dialog = await newEmailDialog(page);
  const about = dialog.getByRole("button", { name: "About Start from" });
  const help = page.getByRole("group", { name: "About Start from" });
  await expect(help).toBeHidden();
  await about.focus();
  await expect(help).toBeVisible();
  await expect(help).toContainText("Your logo goes at the top once you add it in Brand.");
  // Not a tooltip: those hold no links.
  await expect(page.getByRole("tooltip").filter({ hasText: "add it in Brand" })).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(help.getByRole("link", { name: "add it in Brand" })).toBeFocused();
  await expect(help).toBeVisible();
  // Back to the button and it's still open; on past the link and it's closed.
  await page.keyboard.press("Shift+Tab");
  await expect(about).toBeFocused();
  await expect(help).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(help).toBeHidden();
  await expect(dialog).toBeVisible();

  // With the mouse: over the i, across to the link, and it's still there to click.
  await hover(page, about);
  await expect(help).toBeVisible();
  const link = help.getByRole("link", { name: "add it in Brand" });
  const to = (await link.boundingBox())!;
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.waitForTimeout(250);
  await expect(help).toBeVisible();
  await page.mouse.click(to.x + to.width / 2, to.y + to.height / 2);
  await expect(page).toHaveURL(/\/theme$/);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("a tap opens the help, inside the screen, and a tap elsewhere closes it", async ({
    page,
  }) => {
    await open(page);
    const about = palette(page).getByRole("button", { name: "About Blocks" });
    const tip = page.getByRole("tooltip").filter({ hasText: "Click a block to add it" });
    await about.tap();
    await expect(tip).toBeVisible();
    const box = (await tip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1280);
    await designer(page).getByRole("heading", { name: "Properties" }).tap();
    await expect(tip).toBeHidden();
  });
});

test("the palette calls it a Conditional block, with what it does behind its help", async ({
  page,
}) => {
  await open(page);
  await palette(page).locator("summary").filter({ hasText: "Advanced" }).click();
  await expect(
    palette(page).getByRole("button", { name: "Conditional block", exact: true }),
  ).toBeVisible();
  await expect(palette(page).getByText("Show only if")).toHaveCount(0);
  const about = palette(page).getByRole("button", { name: "About Conditional block" });
  await expect(about).toHaveAccessibleDescription(
    "Shows its blocks only when a field is filled in, like a discount code.",
  );
  // Nothing under Advanced but its blocks: the help for adding is beside the Blocks heading.
  await expect(palette(page).locator("details")).not.toContainText("Click");
  await about.hover();
  await expect(
    page.getByRole("tooltip").filter({ hasText: "Shows its blocks only when" }),
  ).toBeVisible();
  await shot(page, "after-palette-conditional-tip");

  await palette(page).getByRole("button", { name: "Conditional block", exact: true }).click();
  await expect(
    body(page).getByRole("listitem", {
      name: "Conditional block: if Guest first name is filled in",
    }),
  ).toBeVisible();
});

const COLUMNS = [
  { id: "el_top", type: "text" },
  { id: "el_row", type: "columns", children: [[{ id: "el_in", type: "text" }], []] },
];
const COLUMNS_TEXTS = { "el_top.text": "Top", "el_in.text": "In a column" };

test("dragging Columns over a Columns block marks no place to drop, and says why beside the pointer", async ({
  page,
}) => {
  await open(page, COLUMNS, COLUMNS_TEXTS);
  const column = body(page).getByRole("list", { name: "Column 2 of 2 columns" });
  const why = designer(page).getByTestId("drag-refused");

  // A Text may go there: its place is marked.
  await dragOver(page, palette(page).getByRole("button", { name: "Text", exact: true }), column);
  await expect(column.locator(":scope > li").last()).toHaveClass(/border-select/);
  await expect(why).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await dragOver(page, palette(page).getByRole("button", { name: "Columns", exact: true }), column);
  await expect(why).toHaveText("Columns can't go inside other columns");
  await expect(column.locator(":scope > li").last()).not.toHaveClass(/border-select/);
  await expect(column.locator(":scope > li").last()).toHaveText("Can't go here");
  await expect(designer(page).getByTestId("drop-here")).toHaveCount(0);
  await shot(page, "after-drag-columns-refused");

  // Over the text in the other column: no line where it would land either.
  await page.mouse.move(0, 0);
  const inside = body(page).getByRole("listitem", { name: 'Text "In a column"' });
  const box = (await inside.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await expect(why).toHaveText("Columns can't go inside other columns");
  await expect(designer(page).getByTestId("drop-here")).toHaveCount(0);

  // Dropped there all the same: nothing moves, and the designer says why.
  await page.mouse.up();
  await expect(body(page).locator(":scope > li[aria-label]")).toHaveCount(2);
  await expect(designer(page).getByRole("status").filter({ hasText: "wasn't added" })).toHaveText(
    "A new Columns block wasn't added: Columns can't go inside other columns.",
  );
});

test("the + inside a column shows Columns and Box as unavailable, with the reason", async ({
  page,
}) => {
  await open(page, COLUMNS, COLUMNS_TEXTS);
  await body(page).getByRole("listitem", { name: 'Text "In a column"' }).hover();
  await body(page)
    .getByRole("button", { name: /^Add a block here, at position 1 in Column 1/ })
    .click();
  const menu = page.getByRole("menu", { name: "Add a block here" });
  const columns = menu.getByRole("menuitem", { name: /^Columns/ });
  await expect(columns).toBeDisabled();
  await expect(columns).toContainText("Columns can't go inside other columns");
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toContainText(
    "A box can't go inside columns",
  );
  await expect(menu.getByRole("menuitem", { name: "Divider", exact: true })).toBeEnabled();
  await shot(page, "after-inserter-in-column");
  await menu.getByRole("menuitem", { name: "Divider", exact: true }).click();
  await expect(
    body(page).getByRole("list", { name: "Column 1 of 2 columns" }).getByRole("listitem"),
  ).toHaveCount(2);
});

test("from the palette, Columns asked for inside a column goes below the columns, and the designer says so", async ({
  page,
}) => {
  await open(page, COLUMNS, COLUMNS_TEXTS);
  const columns = palette(page).getByRole("button", { name: "Columns", exact: true });
  // With a block in the column selected, it's offered, and goes below the columns.
  await body(page).getByRole("button", { name: 'Text "In a column"', exact: true }).click();
  await columns.click();
  await expect(designer(page).getByRole("status").filter({ hasText: "can't go" })).toHaveText(
    "Columns can't go inside other columns. The new Columns block was added below 2 columns instead.",
  );
  const names = await body(page)
    .locator(":scope > li[aria-label]")
    .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  expect(names).toEqual(['Text "Top"', "2 columns", "2 columns"]);
});

test("a selected block's help is behind an i beside its name, and nothing explains itself under its fields", async ({
  page,
}) => {
  await open(page, [{ id: "el_box", type: "section", children: [] }]);
  // Its name shows while the pointer is in the Box: pointed at, then clicked, as a person does.
  await mouseClick(page, body(page).getByRole("button", { name: "Box", exact: true }));
  const properties = designer(page).getByRole("region", { name: "Properties" });
  await expect(properties.getByRole("button", { name: "About Box" })).toHaveAccessibleDescription(
    /It holds text, buttons, images, dividers, spacers and columns, but not another box\./,
  );
  await expect(properties.getByText("A full-width band")).toBeHidden();
  await shot(page, "after-properties-box");
});

test("on a phone, a tapped help stays inside the screen", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    hasTouch: true,
  });
  const page = await context.newPage();
  // A button: on a phone its Properties open, for its label (a text is typed on the canvas and
  // a box has only a look, so neither has any there).
  await open(page, [{ id: "el_go", type: "button", url: "https://example.com" }], {
    "el_go.label": "Go",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await body(page).getByRole("button", { name: 'Button "Go"', exact: true }).click();
  const about = designer(page).getByRole("button", { name: "About Button", exact: true });
  await about.scrollIntoViewIfNeeded();
  await about.tap();
  const tip = page.getByRole("tooltip");
  await expect(tip).toBeVisible();
  const box = (await tip.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "after-390-properties-tip");
  await context.close();
});
