import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { body, designer, openDesigner, properties, seedDesign, template } from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick, steadyPoint } from "./ui.ts";

/**
 * A Text block as a manager edits it on the canvas: "Insert a field" in its formatting bar, one
 * alignment control (the bar's), and typing after coloured or bold words. Driven with the mouse
 * and real keys, at a computer's width and a phone's.
 */

const WIDE = { width: 1280, height: 860 };
const PHONE = { width: 390, height: 844 };
const SIZES = [
  ["1280", WIDE],
  ["390", PHONE],
] as const;

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

const design = [
  { id: "el_hi", type: "text", style: { align: "right" } },
  { id: "el_box", type: "section", children: [{ id: "el_in", type: "text" }] },
];
const words = {
  "el_hi.text": "<p>Hello there, welcome aboard</p><p>See you soon</p>",
  "el_in.text": "<p>In the box</p>",
};

/** The canvas's text being edited. */
function editing(page: Page): Locator {
  return designer(page).locator('[role="textbox"][contenteditable="true"]');
}

function bar(page: Page): Locator {
  return designer(page).getByTestId("format-bar");
}

/** Clicks the middle of `word` on the canvas, where a person sees it, once the canvas holds still. */
async function clickWord(page: Page, word: string, at: "middle" | "end" = "middle"): Promise<void> {
  await expect(body(page).getByText(word, { exact: false }).first()).toBeVisible();
  const point = await steadyPoint(page, async () => {
    const box = await boxOf(page, word);
    return {
      x: at === "end" ? box.x + box.width - 1 : box.x + box.width / 2,
      y: box.y + box.height / 2,
    };
  });
  await page.mouse.move(point.x, point.y);
  await page.mouse.click(point.x, point.y);
}

/** The box of `word` on the canvas. */
async function boxOf(
  page: Page,
  word: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.evaluate((wanted) => {
    const root = document.querySelector('[aria-label="Email"]');
    if (!root) return undefined;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const found = text.data.indexOf(wanted);
      if (found < 0) continue;
      const range = document.createRange();
      range.setStart(text, found);
      range.setEnd(text, found + wanted.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    }
    return undefined;
  }, word);
  if (!box) throw new Error(`"${word}" isn't on the canvas`);
  return box;
}

async function slots(person: SeededPerson): Promise<Record<string, string>> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/slots`,
  );
  const { locales } = (await response.json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  return Object.fromEntries(
    Object.entries(locales["en-US"] ?? {}).map(([slot, { value }]) => [slot, value]),
  );
}

async function storedDesign(
  person: SeededPerson,
): Promise<{ elements: Record<string, unknown>[] }> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  return ((await response.json()) as { design: { elements: Record<string, unknown>[] } }).design;
}

for (const [size, viewport] of SIZES) {
  test(`a Text in a Box, selected: no "+", name tab or block tool lies over its text or its formatting bar (${size})`, async ({
    page,
  }) => {
    const person = await seedDesign(design, words);
    await openDesigner(page, person, viewport);
    await clickWord(page, "box");
    await expect(editing(page)).toBeFocused();
    await page.mouse.move(5, 5);
    const toolbar = (await bar(page).getByRole("toolbar").boundingBox())!;
    const text = (await editing(page).boundingBox())!;
    const controls = designer(page)
      .getByRole("list", { name: "Email", exact: true })
      .locator('button[aria-label^="Add a block here"], [data-testid="block-tab"] button');
    for (const control of await controls.all()) {
      const shown = await control.evaluate((node) => {
        let at: Element | null = node;
        while (at) {
          if (getComputedStyle(at).opacity === "0") return false;
          at = at.parentElement;
        }
        return node.getClientRects().length > 0;
      });
      if (!shown) continue;
      const box = (await control.boundingBox())!;
      const over = (a: typeof box, b: typeof box) =>
        a.x < b.x + b.width - 1 &&
        b.x < a.x + a.width - 1 &&
        a.y < b.y + b.height - 1 &&
        b.y < a.y + a.height - 1;
      expect(over(box, toolbar), (await control.getAttribute("aria-label")) ?? "").toBe(false);
      expect(over(box, { ...text, y: text.y + 2, height: text.height - 4 })).toBe(false);
    }
    await shot(page, `after-text-in-box-${size}`);
  });
}

for (const [size, viewport] of SIZES) {
  test(`a Text's formatting bar has "Insert a field" after Link, and nothing hangs under the text (${size})`, async ({
    page,
  }) => {
    const person = await seedDesign(design, words);
    await openDesigner(page, person, viewport);
    await clickWord(page, "welcome");
    await expect(editing(page)).toBeFocused();
    await expect(bar(page)).toBeVisible();
    await shot(page, `after-detail-bar-${size}`);

    // Nothing under the text: no row of actions for the block's "+" or tools to cover.
    await expect(designer(page).getByTestId("text-actions")).toHaveCount(0);

    // An icon of the bar's own size, right after Link.
    const buttons = bar(page).getByRole("toolbar").getByRole("button");
    const names = await buttons.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("aria-label")),
    );
    expect(names[names.indexOf("Link") + 1]).toBe("Insert a field");
    const detail = bar(page).getByRole("button", { name: "Insert a field", exact: true });
    await expect(detail).toHaveAttribute(
      "title",
      /^Insert a field: words filled in for each email/,
    );
    const link = await bar(page).getByRole("button", { name: "Link", exact: true }).boundingBox();
    const own = await detail.boundingBox();
    expect(own?.width).toBe(link?.width);
    expect(own?.height).toBe(link?.height);
    await expect(detail).toHaveText("");

    // It opens the fields, this email's first, and puts one in where the cursor was.
    await mouseClick(page, detail);
    const menu = page.getByRole("menu", { name: "Fields" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("group").first()).toHaveAccessibleName("This email's fields");
    await shot(page, `after-detail-menu-${size}`);
    await mouseClick(page, menu.getByRole("menuitem", { name: "Insert First name" }));
    await expect(menu).toBeHidden();
    await expect(editing(page)).toBeFocused();
    await expect.poll(async () => (await slots(person))["el_hi.text"]).toContain("{{ firstName }}");
  });
}

test("the bar's Insert a field is one of its stops: the arrow keys reach it and Enter opens it", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person, WIDE);
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  // Shift+Tab from the text reaches the bar, once it shows; End goes to its last control, then
  // back to it.
  const toolbar = bar(page).getByRole("toolbar");
  await expect(toolbar).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(toolbar.locator(":focus")).toHaveCount(1);
  const detail = toolbar.getByRole("button", { name: "Insert a field", exact: true });
  for (let step = 0; step < 20; step++) {
    if (await detail.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("ArrowRight");
  }
  await expect(detail).toBeFocused();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Fields" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  await expect.poll(async () => (await slots(person))["el_hi.text"]).toContain("{{ discount }}");
});

for (const [size, viewport] of SIZES) {
  test(`typing at the end of coloured words is in the text's own colour (${size})`, async ({
    page,
  }) => {
    const person = await seedDesign(design, {
      ...words,
      "el_in.text": '<p>Call <span style="color: #dc2626">now</span></p>',
    });
    await openDesigner(page, person, viewport);
    // The caret put at the end of the red word, by a click there.
    await clickWord(page, "now", "end");
    await expect(editing(page)).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(" please");
    await expect
      .poll(async () => (await slots(person))["el_in.text"])
      .toBe('<p>Call <span style="color: #dc2626">now</span> please</p>');
  });
}

for (const [size, viewport] of SIZES) {
  test(`Ctrl+A, Ctrl+B, then typing: what's typed is bold (${size})`, async ({ page }) => {
    const person = await seedDesign(design, words);
    await openDesigner(page, person, viewport);
    await clickWord(page, "box");
    await expect(editing(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("Bold words");
    await expect(editing(page).locator("strong")).toHaveText("Bold words");
    await expect
      .poll(async () => (await slots(person))["el_in.text"])
      .toBe("<p><strong>Bold words</strong></p>");
    // And with the text of two paragraphs.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await clickWord(page, "welcome");
    await expect(editing(page)).toContainText("welcome");
    await expect(editing(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ControlOrMeta+b");
    await page.keyboard.type("Hi");
    await expect
      .poll(async () => (await slots(person))["el_hi.text"])
      .toBe("<p><strong>Hi</strong></p>");
  });
}

/** The bar's alignment menu: its button, and the choice in it. */
async function align(page: Page, side: "left" | "center" | "right"): Promise<void> {
  await mouseClick(page, bar(page).getByRole("button", { name: /^Alignment/ }));
  const menu = page.getByRole("menu", { name: "Alignment" });
  await expect(menu).toBeVisible();
  const british = side === "center" ? "centre" : side;
  await mouseClick(page, menu.getByRole("menuitemradio", { name: `Align ${british}` }));
  await expect(menu).toBeHidden();
}

for (const [size, viewport] of SIZES) {
  test(`the bar's alignment shows what a right-aligned Text's lines do, and Properties has no other (${size})`, async ({
    page,
  }) => {
    const person = await seedDesign(design, words);
    await openDesigner(page, person, viewport);
    await clickWord(page, "welcome");
    await expect(editing(page)).toBeFocused();
    const button = bar(page).getByRole("button", { name: /^Alignment/ });
    await expect(button).toHaveAccessibleName("Alignment: Right");
    await mouseClick(page, button);
    const menu = page.getByRole("menu", { name: "Alignment" });
    await expect(menu.getByRole("menuitemradio", { name: "Align right" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(menu.getByRole("menuitemradio", { name: "Align left" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await shot(page, `after-align-menu-${size}`);
    await page.keyboard.press("Escape");
    if (size === "1280") {
      await expect(properties(page).getByRole("heading", { name: /^Text/ })).toBeVisible();
      await expect(properties(page).getByRole("combobox", { name: "Alignment" })).toHaveCount(0);
    }
  });
}

test("with the caret in a paragraph the bar aligns that paragraph; with the whole text chosen it aligns the block and clears the paragraphs' own, one step to undo", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person, WIDE);
  await clickWord(page, "soon");
  await expect(editing(page)).toBeFocused();
  await align(page, "center");
  await expect(bar(page).getByRole("button", { name: /^Alignment/ })).toHaveAccessibleName(
    "Alignment: Centre",
  );
  await expect
    .poll(async () => (await slots(person))["el_hi.text"])
    .toBe('<p>Hello there, welcome aboard</p><p style="text-align: center">See you soon</p>');
  // The other paragraph still follows the block: right.
  await clickWord(page, "welcome");
  await expect(bar(page).getByRole("button", { name: /^Alignment/ })).toHaveAccessibleName(
    "Alignment: Right",
  );

  // The whole text: the block's alignment, and no paragraph of its own any more.
  await page.keyboard.press("ControlOrMeta+a");
  await align(page, "left");
  await expect
    .poll(async () => (await slots(person))["el_hi.text"])
    .toBe("<p>Hello there, welcome aboard</p><p>See you soon</p>");
  await expect.poll(async () => (await storedDesign(person)).elements[0]?.style).toBeUndefined();

  // One step back: right again, with its centred paragraph.
  await mouseClick(page, designer(page).getByRole("button", { name: "Undo", exact: true }));
  await expect
    .poll(async () => (await storedDesign(person)).elements[0]?.style)
    .toEqual({ align: "right" });
  await expect
    .poll(async () => (await slots(person))["el_hi.text"])
    .toBe('<p>Hello there, welcome aboard</p><p style="text-align: center">See you soon</p>');
});

test("a Text of one paragraph is aligned as a block from the caret: centred, then left, with nothing of its own", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person, WIDE);
  await clickWord(page, "box");
  await expect(editing(page)).toBeFocused();
  await align(page, "center");
  await expect
    .poll(async () => (await storedDesign(person)).elements[1]?.children)
    .toEqual([{ id: "el_in", type: "text", style: { align: "center" } }]);
  expect((await slots(person))["el_in.text"]).toBe("<p>In the box</p>");
  await align(page, "left");
  await expect
    .poll(async () => (await storedDesign(person)).elements[1]?.children)
    .toEqual([{ id: "el_in", type: "text" }]);
});

test("on a phone, where the block's look isn't changed, the bar aligns the paragraph (390)", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person, PHONE);
  await clickWord(page, "soon");
  await expect(editing(page)).toBeFocused();
  await align(page, "left");
  await expect
    .poll(async () => (await slots(person))["el_hi.text"])
    .toBe('<p>Hello there, welcome aboard</p><p style="text-align: left">See you soon</p>');
  expect((await storedDesign(person)).elements[0]?.style).toEqual({ align: "right" });
});
