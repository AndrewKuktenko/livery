import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  designer,
  DESKTOP,
  openDesigner,
  PHONE,
  saved,
  seedDesign,
  shot,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick, showDeveloperDetails } from "./ui.ts";

/**
 * A Text never shows a manager its HTML (docs/adr/0098): what the rich editor can show opens as
 * rich text, in the one form the editor writes, so opening and saving it again changes nothing;
 * what it can't keep is said in plain words, with a way to keep the original as it was. The HTML
 * view is for developer details alone.
 */

/** The Brightline email's "view in browser" line: a link whose words are coloured and underlined. */
const VIEW_LINE =
  '<p>Trouble viewing this email? <a href="https://example.com/view"><span style="color: #363636"><u>Click here</u></span></a> to view in browser.</p>';
/** Marks in other orders, around and inside a link; spaces and line breaks of a real email. */
const NESTED =
  '<p><u><a href="https://example.com/a"><b>Book</b> now</a></u> &nbsp; <span style="color: #c2410c"><a href="https://example.com/b"><em>Deals</em></a></span><br>See <s>old</s> prices</p>';
/** A size the editor can't keep. */
const SIZED = '<p>Small print <span style="font-size: 0.7em">here</span> for you</p>';

const design = [
  { id: "el_view", type: "text" },
  { id: "el_nested", type: "text" },
  { id: "el_sized", type: "text" },
];
const texts = {
  "el_view.text": VIEW_LINE,
  "el_nested.text": NESTED,
  "el_sized.text": SIZED,
};

async function stored(person: SeededPerson, slot: string): Promise<string> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/slots`,
  );
  const { locales } = (await response.json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  return locales["en-US"]![slot]!.value;
}

/** The canvas's text being edited. */
function editing(page: Page): Locator {
  return designer(page).locator('[role="textbox"][contenteditable="true"]');
}

/** Clicks the words `word` on the canvas, as a person does, so the text opens there. */
async function clickWords(page: Page, word: string): Promise<void> {
  const words = body(page).getByText(word, { exact: false }).first();
  await words.scrollIntoViewIfNeeded();
  await mouseClick(page, words);
  await expect(editing(page)).toBeFocused();
}

/** Presses the notice's button named `name`, brought into view first. */
async function pressNotice(page: Page, name: string): Promise<void> {
  const button = notice(page).getByRole("button", { name });
  await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await mouseClick(page, button);
}

/** Types a letter at the end of the text and takes it out again, each saved; what's stored after. */
async function touch(page: Page, person: SeededPerson, slot: string): Promise<string> {
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("Q");
  await expect.poll(() => stored(person, slot)).toContain("Q");
  await page.keyboard.press("Backspace");
  await expect.poll(() => stored(person, slot)).not.toContain("Q");
  await saved(page);
  return stored(person, slot);
}

const htmlView = (page: Page) => designer(page).getByTestId("text-html");
const notice = (page: Page) => designer(page).getByTestId("text-not-kept");

for (const viewport of [DESKTOP, PHONE]) {
  const at = String(viewport.width);

  test(`at ${at} px a link with coloured, underlined, bold words opens as rich text and is stored unchanged after an edit undone`, async ({
    page,
  }) => {
    const person = await seedDesign(design, texts);
    await openDesigner(page, person, viewport);

    await clickWords(page, "Trouble viewing");
    await expect(htmlView(page)).toHaveCount(0);
    await expect(notice(page)).toHaveCount(0);
    const link = editing(page).getByRole("link", { name: "Click here" });
    await expect(link.locator("u")).toHaveText("Click here");
    await expect(link.locator('span[style*="color"]')).toHaveCSS("color", "rgb(54, 54, 54)");
    await shot(page, `g1-view-line-${at}`);
    expect(await touch(page, person, "el_view.text")).toBe(VIEW_LINE);

    // Other orders are read whole and written in the editor's own: nothing lost, and once
    // written, written the same again.
    await clickWords(page, "See");
    await expect(notice(page)).toHaveCount(0);
    await expect(
      editing(page).getByRole("link", { name: "Book now" }).locator("strong"),
    ).toHaveText("Book");
    const once = await touch(page, person, "el_nested.text");
    expect(once).toBe(
      '<p><a href="https://example.com/a"><u><strong>Book</strong> now</u></a> &nbsp; <a href="https://example.com/b"><span style="color: #c2410c"><em>Deals</em></span></a><br>See <s>old</s> prices</p>',
    );
    expect(await touch(page, person, "el_nested.text")).toBe(once);
  });

  test(`at ${at} px a text with formatting the editor can't keep opens as rich text, says so, and can be kept as it was`, async ({
    page,
  }) => {
    const person = await seedDesign(design, texts);
    await openDesigner(page, person, viewport);

    await clickWords(page, "Small print");
    await expect(htmlView(page)).toHaveCount(0);
    await expect(notice(page)).toContainText("Some formatting from elsewhere couldn't be kept");
    await expect(designer(page).getByRole("button", { name: "Edit the HTML" })).toHaveCount(0);
    await shot(page, `g1-not-kept-${at}`);

    // An edit saves it without that size.
    expect(await touch(page, person, "el_sized.text")).toBe("<p>Small print here for you</p>");

    // Keep the original: it's stored as it was, and shown as the email shows it.
    await pressNotice(page, "Keep the original");
    await expect.poll(() => stored(person, "el_sized.text")).toBe(SIZED);
    await expect(notice(page)).toContainText("The original is kept as it was");
    await expect(designer(page).getByTestId("text-kept")).toContainText("Small print here");
    await expect(htmlView(page)).toHaveCount(0);
    await shot(page, `g1-kept-${at}`);

    // And edited here after all.
    await pressNotice(page, "Edit here");
    await expect(editing(page)).toBeVisible();
  });
}

test("with developer details on, a text the editor can't keep opens in the HTML view", async ({
  page,
}) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);
  await showDeveloperDetails(page);
  await mouseClick(page, body(page).getByText("Small print", { exact: false }).first());
  await expect(htmlView(page)).toHaveValue(SIZED);
  await expect(designer(page)).toContainText("styles the rich editor can't keep");
  await shot(page, "g1-developer-html-1280");
});

test("spaces typed one after another are sent as typed: the canvas and the stored text keep the gap", async ({
  page,
}) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);
  await clickWords(page, "Trouble viewing");
  await page.keyboard.press("End");
  await page.keyboard.type(" Menu   Deals");
  await expect.poll(() => stored(person, "el_view.text")).toContain("Deals");
  await saved(page);
  // Three spaces show as three in an email: two that don't break and one that may.
  expect(await stored(person, "el_view.text")).toContain("Menu&nbsp;&nbsp; Deals");
  // Shown away from the editor, the canvas draws the same gap the editor did.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const gap = await body(page)
    .getByTestId("email-text")
    .filter({ hasText: "Menu" })
    .evaluate((node) => {
      const text = node.textContent ?? "";
      return text.slice(text.indexOf("Menu") + 4, text.indexOf("Deals"));
    });
  expect(gap).toHaveLength(3);
});

test("an edit taken back while its save is still on its way is saved too", async ({ page }) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);
  // The text's save reaches the server at once, but its answer is held back until the letter
  // is taken out again: as on a slow connection.
  const gate: { release?: () => void } = {};
  const held = new Promise<void>((resolve) => (gate.release = resolve));
  let reached = false;
  await page.route("**/v1/templates/*/slots/el_view.text/en-US", async (route) => {
    const answer = await route.fetch();
    if (!reached && (route.request().postData() ?? "").includes("Q")) {
      reached = true;
      await held;
    }
    await route.fulfill({ response: answer });
  });
  await clickWords(page, "Trouble viewing");
  await page.keyboard.press("End");
  await page.keyboard.type("Q");
  await expect.poll(() => stored(person, "el_view.text")).toContain("Q");
  await page.keyboard.press("Backspace");
  // Past the moment an edit waits before it's saved, the first save answers.
  await page.waitForTimeout(800);
  gate.release?.();
  await expect.poll(() => stored(person, "el_view.text")).toBe(VIEW_LINE);
  await saved(page);
});
