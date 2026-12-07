import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  DESKTOP,
  designer,
  openDesigner,
  PHONE,
  saved,
  seedDesign,
  sentEmail,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick, steadyPoint } from "./ui.ts";

/**
 * A size on some of a Text's words, from the formatting bar beside the colour (docs/adr/0101): a
 * named size, the same as Text size has, or one of their own (Custom…), and Block's size to take
 * it off. The canvas draws it as the email sends it, and Undo takes it back. With the mouse and
 * real keys, at a computer's width and a phone's.
 */

const design = [{ id: "el_hi", type: "text" }];
const words = { "el_hi.text": "<p>Hello there, welcome aboard</p>" };

function editing(page: Page): Locator {
  return designer(page).locator('[role="textbox"][contenteditable="true"]');
}

function bar(page: Page): Locator {
  return designer(page).getByTestId("format-bar");
}

function sizeButton(page: Page): Locator {
  return bar(page).getByRole("button", { name: /^Size of the selected text/ });
}

async function stored(person: SeededPerson): Promise<string> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/slots`,
  );
  const { locales } = (await response.json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  return locales["en-US"]!["el_hi.text"]!.value;
}

/** Where `word` is on screen, in the canvas's text, once the canvas holds still. */
async function wordAt(page: Page, word: string): Promise<{ x: number; y: number }> {
  await expect(body(page).getByText(word, { exact: false }).first()).toBeVisible();
  return steadyPoint(page, () => wordNow(page, word));
}

async function wordNow(page: Page, word: string): Promise<{ x: number; y: number }> {
  const box = await page.evaluate((wanted) => {
    const root = document.querySelector('[aria-label="Email"]');
    const walker = document.createTreeWalker(root!, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const at = text.data.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + wanted.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }
    return undefined;
  }, word);
  if (!box) throw new Error(`"${word}" isn't on the canvas`);
  return box;
}

/** Selects `word` with a double click, the editor already open. */
async function selectWord(page: Page, word: string): Promise<void> {
  const { x, y } = await wordAt(page, word);
  await page.mouse.move(x, y);
  // A double click of its own, not the third press of a click before it.
  await page.waitForTimeout(600);
  await page.mouse.dblclick(x, y);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()).trim())).toBe(word);
}

/** Picks `size` from the size menu, with the mouse. */
async function pickSize(page: Page, size: string): Promise<void> {
  await mouseClick(page, sizeButton(page));
  const menu = page.getByRole("menu", { name: "Text size" });
  await expect(menu).toBeVisible();
  await mouseClick(page, menu.getByRole("menuitemradio", { name: new RegExp(`^${size}`) }));
  await expect(menu).toBeHidden();
}

for (const [width, viewport] of [
  [1280, DESKTOP],
  [390, PHONE],
] as const) {
  test(`at ${width} px, a size goes on the selected words, Custom… takes a number, Block's size takes it off, and Undo puts it back`, async ({
    page,
  }) => {
    const person = await seedDesign(design, words);
    await openDesigner(page, person, viewport);
    const { x, y } = await wordAt(page, "welcome");
    await page.mouse.click(x, y);
    await expect(editing(page)).toBeFocused();
    // At the caret, the block's size: 16 px, Normal.
    await expect(sizeButton(page)).toHaveAccessibleName(
      "Size of the selected text: Block's size (Normal)",
    );

    // Large on "welcome": on the canvas at once, stored as the editor writes it.
    await selectWord(page, "welcome");
    await pickSize(page, "Large");
    const welcome = editing(page).locator("span", { hasText: "welcome" });
    await expect(welcome).toHaveCSS("font-size", "20px");
    await expect(welcome).toHaveCSS("line-height", "25px");
    await expect(sizeButton(page)).toHaveAccessibleName("Size of the selected text: Large");
    await expect(sizeButton(page)).toHaveText("20");
    await saved(page);
    await expect
      .poll(() => stored(person))
      .toBe('<p>Hello there, <span style="font-size: 20px">welcome</span> aboard</p>');
    await shot(page, `text-size-large-${width}`);

    // Custom… 28 on "Hello", typed and applied with Enter.
    await selectWord(page, "Hello");
    await mouseClick(page, sizeButton(page));
    const menu = page.getByRole("menu", { name: "Text size" });
    await mouseClick(page, menu.getByRole("menuitemradio", { name: /^Custom/ }));
    const custom = page.getByRole("group", { name: "Text size" });
    const field = custom.getByRole("textbox", { name: "Size in pixels" });
    await expect(field).toBeFocused();
    await shot(page, `text-size-custom-${width}`);
    await page.keyboard.type("28");
    await page.keyboard.press("Enter");
    await expect(custom).toBeHidden();
    await expect(editing(page).locator("span", { hasText: "Hello" })).toHaveCSS(
      "font-size",
      "28px",
    );
    await saved(page);
    await expect
      .poll(() => stored(person))
      .toBe(
        '<p><span style="font-size: 28px">Hello</span> there, <span style="font-size: 20px">welcome</span> aboard</p>',
      );
    // The lines don't overlap: the line grew to hold the biggest words.
    const line = (await editing(page).locator("p").first().boundingBox())!;
    expect(line.height).toBeGreaterThanOrEqual(35);
    await shot(page, `text-size-two-${width}`);

    // In the Inbox view, a phone's, the email has them as a phone shows them: words over 24px
    // two thirds as big, never under 24px (docs/adr/0104).
    await showView(page, "Inbox");
    const sent = await sentEmail(page, "welcome");
    await expect(sent.locator("span", { hasText: "welcome" })).toHaveCSS("font-size", "20px");
    await expect(sent.locator("span", { hasText: "welcome" })).toHaveCSS("line-height", "25px");
    await expect(sent.locator("span", { hasText: "Hello" })).toHaveCSS("font-size", "24px");
    await shot(page, `text-size-inbox-${width}`);
    await showView(page, viewport === PHONE ? "Mobile" : "Desktop");

    // Block's size takes "welcome"'s off; Undo brings it back.
    const again = await wordAt(page, "welcome");
    await page.mouse.click(again.x, again.y);
    await expect(editing(page)).toBeFocused();
    await selectWord(page, "welcome");
    await expect(sizeButton(page)).toHaveAccessibleName("Size of the selected text: Large");
    await pickSize(page, "Block's size");
    await expect(editing(page).locator("span", { hasText: "welcome" })).toHaveCount(0);
    await saved(page);
    await expect
      .poll(() => stored(person))
      .toBe('<p><span style="font-size: 28px">Hello</span> there, welcome aboard</p>');

    await page.keyboard.press("ControlOrMeta+z");
    await expect(editing(page).locator("span", { hasText: "welcome" })).toHaveCSS(
      "font-size",
      "20px",
    );
    await saved(page);
    await expect
      .poll(() => stored(person))
      .toBe(
        '<p><span style="font-size: 28px">Hello</span> there, <span style="font-size: 20px">welcome</span> aboard</p>',
      );
    await shot(page, `text-size-undone-${width}`);
  });
}
