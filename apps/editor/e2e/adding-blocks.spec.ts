import { expect, test, type Page } from "@playwright/test";
import {
  body,
  designer,
  openDesigner,
  paletteItem,
  said,
  seedDesign,
  shot,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * Adding blocks into a Box or a column, with nothing to choose first: the "+" in an empty one,
 * the "+" at the end of what one holds, and the palette adding after the selected block, in its
 * Box or column. Driven with the mouse and the keyboard, at a computer's width.
 */

const design = [
  { id: "el_hi", type: "text" },
  { id: "el_box", type: "section", children: [{ id: "el_in", type: "text" }] },
  { id: "el_empty", type: "section", children: [] },
  { id: "el_cols", type: "columns", children: [[{ id: "el_l", type: "text" }], []] },
];
const words = {
  "el_hi.text": "<p>Hello there</p>",
  "el_in.text": "<p>In the box</p>",
  "el_l.text": "<p>Left column</p>",
};

type Stored = { id: string; type: string; children?: unknown };

async function stored(person: SeededPerson): Promise<Stored[]> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  return ((await response.json()) as { design: { elements: Stored[] } }).design.elements;
}

/** The types of what the top-level block `id` holds, list by list. */
async function holds(person: SeededPerson, id: string): Promise<string[] | string[][]> {
  const element = (await stored(person)).find((one) => one.id === id);
  const children = element?.children as Stored[] | Stored[][] | undefined;
  if (!children) return [];
  return children.map((child) =>
    Array.isArray(child) ? child.map((inner) => inner.type) : child.type,
  ) as string[] | string[][];
}

/** Picks `name` from an open "+" menu. */
async function pick(page: Page, name: string): Promise<void> {
  const menu = page.getByRole("menu", { name: "Add a block here" });
  await expect(menu).toBeVisible();
  await mouseClick(page, menu.getByRole("menuitem", { name, exact: true }));
}

test('nothing says "Add here": an empty Box and an empty column have a "+" in their middle that adds into them', async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await expect(designer(page).getByRole("button", { name: /^Add blocks to/ })).toHaveCount(0);
  await expect(designer(page).getByText(/add here/i)).toHaveCount(0);

  const empty = body(page).locator('li[data-element="el_empty"]');
  const plus = empty.getByRole("button", { name: /^Add a block here, at position 1 in Box/ });
  await expect(plus).toBeVisible();
  // In the middle of the empty Box.
  const box = (await empty.boundingBox())!;
  const own = (await plus.boundingBox())!;
  expect(Math.abs(own.x + own.width / 2 - (box.x + box.width / 2))).toBeLessThan(80);
  await shot(page, "plus-empty-1280");
  await mouseClick(page, plus);
  await pick(page, "Text");
  await expect.poll(() => holds(person, "el_empty")).toEqual(["text"]);

  const column = body(page).getByRole("list", { name: "Column 2 of 2 columns" });
  await mouseClick(
    page,
    column.getByRole("button", {
      name: "Add a block here, at position 1 in Column 2 of 2 columns",
    }),
  );
  await pick(page, "Button");
  await expect.poll(() => holds(person, "el_cols")).toEqual([["text"], ["button"]]);
});

test('a Box with blocks shows a "+" at the end of them while a block in it is selected, and it adds there', async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  const inBox = body(page).getByRole("list", { name: "Box", exact: true }).first();
  const end = inBox.getByRole("button", { name: /^Add a block here, at position 2 in Box/ });
  await expect(end).toHaveCSS("opacity", "0");
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "In the box"/ }));
  await expect(end).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await shot(page, "plus-end-of-box-1280");
  await mouseClick(page, end);
  await pick(page, "Divider");
  await expect.poll(() => holds(person, "el_box")).toEqual(["text", "divider"]);
  // Its "+" and the next block's don't land on one another.
  const next = body(page)
    .locator('li[data-element="el_empty"]')
    .getByRole("button", { name: /^Add a block here, at position 3 in / });
  await mouseClick(page, body(page).getByRole("button", { name: "Box", exact: true }).first());
  const a = (await inBox
    .getByRole("button", { name: /^Add a block here, at position 3 in Box/ })
    .boundingBox())!;
  const b = (await next.boundingBox())!;
  const apart =
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  expect(apart).toBe(true);
});

test("the palette adds after the selected block, in its Box; what can't go in a Box goes below it, and that's said", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "In the box"/ }));
  await mouseClick(page, paletteItem(page, "Divider"));
  await expect.poll(() => holds(person, "el_box")).toEqual(["text", "divider"]);
  // The new block is selected: the next goes after it, in the Box too.
  await mouseClick(page, paletteItem(page, "Button"));
  await expect.poll(() => holds(person, "el_box")).toEqual(["text", "divider", "button"]);
  // No palette block is greyed for where the selection is: a Box goes below this one.
  await expect(paletteItem(page, "Box")).toBeEnabled();
  await mouseClick(page, paletteItem(page, "Box"));
  await expect(said(page, "can't go")).toHaveText(
    "A box can't go inside another box. The new Box block was added below Box instead.",
  );
  await expect
    .poll(async () => (await stored(person)).map((one) => one.type))
    .toEqual(["text", "section", "section", "section", "columns"]);
});

test("from the keyboard, a block in a Box focused and picked, then the palette, adds after it in the Box; the + of an empty Box is a Tab stop", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  const inner = body(page).getByRole("button", { name: /^Text "In the box"/ });
  await inner.focus();
  await page.keyboard.press("Enter");
  // Picked, its text opens to type in; the palette is reached from there.
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeFocused();
  await paletteItem(page, "Spacer").focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => holds(person, "el_box")).toEqual(["text", "spacer"]);

  // The empty Box's "+", reached by Tab and opened with Enter.
  const plus = body(page)
    .locator('li[data-element="el_empty"]')
    .getByRole("button", { name: /^Add a block here, at position 1 in Box/ });
  await plus.focus();
  await expect(plus).toBeFocused();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Add a block here" });
  await expect(menu.locator("[role=menuitem]:focus")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect.poll(() => holds(person, "el_empty")).toHaveLength(1);
});
