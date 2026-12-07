import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  card,
  designer,
  openDesigner,
  scrollsSideways,
  seedDesign,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";

/**
 * The Desktop canvas shows the email at the width it's sent at (docs/adr/0097), whatever the
 * window's width and the Brand's email width: a long paragraph breaks into the same lines as in
 * the compiled email, and a full-width button's label is whole.
 */

const LONG =
  "Thank you for booking with Harbour. Your room overlooks the old quay, where the fishing boats come in before breakfast and the bakery opens at six. Check-in is from three in the afternoon, and the front desk keeps your bags if you arrive earlier than that. Breakfast is served in the garden room until half past ten, later on Sundays.";
const LABEL = "Confirm my booking and choose a room with a view of the harbour";

const elements = [
  { id: "el_long", type: "text" },
  {
    id: "el_button",
    type: "button",
    url: "https://harbour.example/confirm",
    style: { fullWidth: true },
  },
  {
    id: "el_cols",
    type: "columns",
    children: [[{ id: "el_left", type: "text" }], [{ id: "el_right", type: "text" }]],
  },
];
const words = {
  "el_long.text": `<p>${LONG}</p>`,
  "el_button.label": LABEL,
  "el_left.text": `<p>${LONG.slice(0, 150)}</p>`,
  "el_right.text": `<p>${LONG.slice(150)}</p>`,
};

/**
 * The lines the text starting with `start` breaks into, in `root`: each word goes on the line
 * its box (a Range's rect) is on.
 */
async function linesOf(root: Locator, start: string): Promise<string[]> {
  return root.evaluate((node, starts) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const lines: { top: number; words: string[] }[] = [];
    let found = false;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const value = text.textContent ?? "";
      if (!value.trim().startsWith(starts)) continue;
      found = true;
      const range = document.createRange();
      for (const match of value.matchAll(/\S+/g)) {
        range.setStart(text, match.index);
        range.setEnd(text, match.index + match[0].length);
        const top = Math.round(range.getClientRects()[0]!.top);
        const line = lines.find((l) => Math.abs(l.top - top) < 4);
        if (line) line.words.push(match[0]);
        else lines.push({ top, words: [match[0]] });
      }
      break;
    }
    if (!found) throw new Error(`No text starting "${starts}"`);
    return lines.map((line) => line.words.join(" "));
  }, start);
}

/**
 * Whether the button's label on the canvas is cut off (clipped or ellipsised by anything it's
 * in) and whether it's all inside the card.
 */
async function labelWhole(page: Page): Promise<{ clipped: boolean; inCard: boolean }> {
  return designer(page)
    .getByTestId("email-page")
    .getByText(LABEL)
    .evaluate((node) => {
      const cardBox = node.closest('[data-testid="email-body"]')!.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      let clipped = false;
      for (let el: Element | null = node; el && !el.matches("[data-testid=email-page]");) {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        if (style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth) clipped = true;
        if (style.overflowX !== "visible" && (text.left < box.left || text.right > box.right)) {
          clipped = true;
        }
        el = el.parentElement;
      }
      return { clipped, inCard: text.left >= cardBox.left && text.right <= cardBox.right };
    });
}

/** The email as it's sent (the drafts compiled), laid out in a window wider than any email. */
async function compiled(page: Page, person: SeededPerson): Promise<Page> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const sent = await page.context().newPage();
  await sent.setViewportSize({ width: 1000, height: 1200 });
  await sent.setContent(html);
  await expect(sent.getByText(LABEL)).toBeVisible();
  return sent;
}

for (const emailWidth of [600, 700, 800]) {
  test(`a ${String(emailWidth)}px email wraps on the canvas as it does when sent, at 1280, 1440 and 1728`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const person = await seedDesign(elements, words, { emailWidth: String(emailWidth) });
    const sent = await compiled(page, person);
    const sentLines = {
      long: await linesOf(sent.locator("body"), LONG.slice(0, 20)),
      left: await linesOf(sent.locator("body"), LONG.slice(0, 20)),
      right: await linesOf(sent.locator("body"), LONG.slice(150, 170).trim()),
      label: await linesOf(sent.locator("body"), LABEL.slice(0, 20)),
    };
    // The paragraph is long enough to break, and to break differently at each width.
    expect(sentLines.long.length).toBeGreaterThan(3);
    await sent.close();

    await openDesigner(page, person);
    for (const width of [1280, 1440, 1728]) {
      await page.setViewportSize({ width, height: 1400 });
      const at = `${String(emailWidth)}px email in a ${String(width)}px window`;
      await expect(card(page), at).toHaveCSS("width", `${String(emailWidth)}px`);
      const canvas = designer(page).getByTestId("email-page");
      expect(await linesOf(canvas, LONG.slice(0, 20)), at).toEqual(sentLines.long);
      expect(await linesOf(canvas, LONG.slice(150, 170).trim()), at).toEqual(sentLines.right);
      expect(await linesOf(canvas, LABEL.slice(0, 20)), at).toEqual(sentLines.label);

      // The button's label is whole: nothing of it is cut off or past the card's edge.
      expect(await labelWhole(page), at).toEqual({ clipped: false, inCard: true });
      // The whole card is in the window: nothing of the email is off to the side.
      const box = (await card(page).boundingBox())!;
      expect(box.x, at).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, at).toBeLessThanOrEqual(width);
      expect(await scrollsSideways(page), at).toBe(false);
      await shot(page, `width-${String(width)}-email-${String(emailWidth)}`);
    }
  });
}

/** Where the end of `word` is on the canvas, a pixel inside it. */
async function endOf(page: Page, word: string): Promise<{ x: number; y: number }> {
  return designer(page)
    .getByTestId("email-page")
    .evaluate((node, wanted) => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const at = (text.textContent ?? "").indexOf(wanted);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + wanted.length);
        const box = range.getBoundingClientRect();
        return { x: box.right - 1, y: box.top + box.height / 2 };
      }
      throw new Error(`No "${wanted}" on the canvas`);
    }, word);
}

const BUTTON_NAME = /^Button "Confirm my booking/;

for (const [width, emailWidth] of [
  [1280, 800],
  [1280, 600],
  [1728, 700],
] as const) {
  test(`with a ${String(emailWidth)}px email in a ${String(width)}px window, a click puts the caret where clicked, a block drags by its handle, and Properties change the selected block`, async ({
    page,
  }) => {
    const person = await seedDesign(elements, words, { emailWidth: String(emailWidth) });
    await openDesigner(page, person, { width, height: 1000 });
    // The panes rearrange for the new window size within a frame or two: the card at its place.
    await expect(card(page)).toHaveCSS("width", `${String(emailWidth)}px`);
    let was = await card(page).boundingBox();
    await expect(async () => {
      await page.waitForTimeout(100);
      const now = await card(page).boundingBox();
      const still = now?.x === was?.x && now?.y === was?.y;
      was = now;
      expect(still).toBe(true);
    }).toPass();
    const name = `editing-${String(width)}-email-${String(emailWidth)}`;
    const blocks = designer(page).getByRole("list", { name: "Email", exact: true });
    const top = blocks.locator(":scope > li");

    // A click at the end of "breakfast" opens the text there: typing goes right after it.
    const end = await endOf(page, "breakfast");
    await page.mouse.move(end.x, end.y);
    await page.mouse.click(end.x, end.y);
    const editor = designer(page).locator('[role="textbox"][contenteditable="true"]');
    await expect(editor).toBeFocused();
    await page.keyboard.type(" and coffee");
    await expect(editor).toContainText("come in before breakfast and coffee and the bakery");
    // The text's toolbar sits just above the text it formats, inside the window: measured once
    // it shows, where it has been placed.
    await expect(designer(page).getByTestId("format-bar")).toBeVisible();
    const toolbar = (await designer(page).getByTestId("format-bar").boundingBox())!;
    const text = (await editor.boundingBox())!;
    expect(toolbar.x).toBeGreaterThanOrEqual(text.x - 40);
    expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(width);
    expect(Math.abs(toolbar.y + toolbar.height - text.y)).toBeLessThan(60);
    await shot(page, `${name}-typing`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    // The Button, dragged by its handle above the long text, goes there.
    await top.nth(1).hover();
    const grip = blocks.getByRole("button", { name: /^Move Button "Confirm my booking/ });
    await expect(grip).toBeVisible();
    const from = (await grip.boundingBox())!;
    const target = (await top.first().boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, {
      steps: 4,
    });
    await page.mouse.move(target.x + target.width / 2, target.y + 4, { steps: 12 });
    await page.mouse.up();
    await expect(top.first()).toHaveAttribute("data-element", "el_button");
    // dnd-kit ignores a click for a moment after a drop; no hand clicks that fast.
    await page.waitForTimeout(150);

    // Selected with a click, the Button's Properties show, and change it on the canvas.
    const button = (await blocks.getByRole("button", { name: BUTTON_NAME }).boundingBox())!;
    await page.mouse.click(button.x + 8, button.y + button.height / 2);
    const panel = designer(page).getByRole("region", { name: "Properties" });
    const widthField = panel.getByLabel("Width", { exact: true });
    await expect(widthField).toHaveValue("full");
    await shot(page, `${name}-properties`);
    await widthField.selectOption({ label: "Fits its label (default)" });
    const label = designer(page).getByTestId("email-page").getByText(LABEL);
    await expect
      .poll(async () => (await label.boundingBox())!.width)
      .toBeLessThan(emailWidth - 120);
    // The card stayed as wide as the email.
    await expect(card(page)).toHaveCSS("width", `${String(emailWidth)}px`);
  });
}

test("Properties lying over an 800px email at 1280 close with their ✕ and come back with the Properties button; Mobile and a phone's window show the email at a phone's width", async ({
  page,
}) => {
  const person = await seedDesign(elements, words, { emailWidth: "800" });
  await openDesigner(page, person, { width: 1280, height: 1000 });
  const panel = designer(page).getByRole("region", { name: "Properties" });
  // Nothing selected, nothing over the email: the way to its background and card is above it.
  await expect(panel).toBeHidden();
  await expect(
    designer(page).getByRole("button", { name: /^Email background and card/ }),
  ).toBeVisible();
  const blocks = designer(page).getByRole("list", { name: "Email", exact: true });
  const button = (await blocks.getByRole("button", { name: BUTTON_NAME }).boundingBox())!;
  await page.mouse.click(button.x + 8, button.y + button.height / 2);
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close Properties" }).click();
  await expect(panel).toBeHidden();
  const back = designer(page).getByRole("button", { name: /^Properties of Button/ });
  await expect(back).toBeVisible();
  await shot(page, "over-1280-email-800-closed");
  await back.click();
  await expect(panel).toBeVisible();

  await showView(page, "Mobile");
  await expect(card(page)).toHaveCSS("width", "375px");
  expect(await scrollsSideways(page)).toBe(false);
  // At a phone's width the label wraps, as the sent email's does: none of it is cut off.
  expect(await labelWhole(page)).toEqual({ clipped: false, inCard: true });
  await shot(page, "over-1280-email-800-mobile");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(card(page)).toHaveCSS("width", /^3\d\dpx$/);
  expect(await scrollsSideways(page)).toBe(false);
  expect(await labelWhole(page)).toEqual({ clipped: false, inCard: true });
  await shot(page, "phone-390-email-800");
});
