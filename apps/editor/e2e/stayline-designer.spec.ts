import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedStayline } from "../../reference-app/src/workspace.ts";
import { apiUrl, openEmailPublish, seedPerson, signIn } from "./seed.ts";
import { makeItOurs, changesItem, mouseClick, seeWhatChanged, steadyPoint } from "./ui.ts";

/**
 * The designer on Stayline as the reference app seeds it (Metro Suites, one of its Workspaces),
 * driven the way people and tools drive it: the mouse on a word of the canvas, real keys, clicks
 * with and without a click count.
 */

test.use({ viewport: { width: 1440, height: 900 } });

async function openStayline(page: Page, template: string): Promise<void> {
  const person = await seedPerson({});
  const livery = { baseUrl: apiUrl, fetch: globalThis.fetch };
  const { workspaces } = await seedStayline({ ...livery, operator: person });
  const { workspaceId } = workspaces["metro-suites"];
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/${template}`);
  await expect(designer(page).getByRole("list", { name: "Email", exact: true })).toBeVisible();
  // Everything above the canvas loaded, so the canvas stays where a person aims.
  await expect(page.getByRole("textbox", { name: "Subject" })).toHaveText(/Booking|Welcome/);
  await page.waitForLoadState("networkidle");
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

/** The canvas's text being edited. */
function editing(page: Page) {
  return designer(page).locator('[role="textbox"][contenteditable="true"]');
}

/** The middle of `word` on the canvas, where a person would click it. */
async function pointAt(page: Page, word: string): Promise<{ x: number; y: number }> {
  const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
  await expect(canvas.getByText(word, { exact: false }).first()).toBeVisible();
  const point = await page.evaluate((wanted) => {
    const root = document.querySelector('[aria-label="Email"]');
    if (!root) return undefined;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const at = text.data.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + wanted.length);
      const box = range.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    }
    return undefined;
  }, word);
  if (!point) throw new Error(`"${word}" isn't on the canvas`);
  return point;
}

async function clickWord(page: Page, word: string): Promise<void> {
  const { x, y } = await steadyPoint(page, () => pointAt(page, word));
  await page.mouse.click(x, y);
}

const BOOKING = "Hi Ada, we look forward to seeing you on 12 May 2027 for 3 nights.";
/** Guest welcome's blocks around its text: Stayline's logo above, and its footer below. */
const LOGO = "Logo";
const FOOTER = 'Text "Name · Address · Phone You get this ema…"';

test("Booking confirmed: a click on a word, End and typing add the sentence at the end, after the chips; Undo takes it back and drops nothing", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  // The first click opens the text, the line wrapping before the check-in date's chip.
  await clickWord(page, "forward");
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" We can't wait to host you!");
  await expect(editing(page)).toHaveText(`${BOOKING} We can't wait to host you!`);
  await makeItOurs(page);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(editing(page)).toHaveText(BOOKING);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/couldn't|dropped/i)).toHaveCount(0);
  // Its Redo is still there: nothing was dropped.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(designer(page)).toContainText("We can't wait to host you!");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByText(/couldn't|dropped/i)).toHaveCount(0);
});

test("Guest welcome: a click in the gap between two paragraphs puts the cursor at the end of the first; End and typing stay there", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const ready = await pointAt(page, "ready");
  const bookings = await pointAt(page, "bookings");
  // Between the lines: where a click on the block, rather than on a word, often lands.
  await page.mouse.click(ready.x, (ready.y + bookings.y) / 2);
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" See you soon!");
  const paragraphs = editing(page).locator("p");
  await expect(paragraphs.first()).toHaveText("Hi Ada, your guest profile is ready. See you soon!");
  await expect(paragraphs.nth(1)).toHaveText("Sign in to see your bookings.");
});

test("Booking confirmed: in an open text, a click on a word then Cmd+Right, or Home, go to the ends of the paragraph", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  await clickWord(page, "seeing");
  await expect(editing(page)).toBeFocused();
  await clickWord(page, "look");
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type(" See you!");
  await expect(editing(page)).toHaveText(`${BOOKING} See you!`);
  await clickWord(page, "nights.");
  await page.keyboard.press("Home");
  await page.keyboard.type("Dear guest. ");
  await expect(editing(page)).toHaveText(`Dear guest. ${BOOKING} See you!`);
});

for (const [how, open] of [
  ["as the first click on the text", false],
  ["in a text already open", true],
] as const) {
  test(`Guest welcome: a triple-click on a paragraph ${how} selects it, and typing replaces it, chip and all`, async ({
    page,
  }) => {
    await openStayline(page, "guest.welcome");
    if (open) {
      await clickWord(page, "Sign");
      await expect(editing(page)).toBeFocused();
    }
    const { x, y } = await pointAt(page, "profile");
    await page.mouse.click(x, y, { clickCount: 3 });
    await expect
      .poll(() => page.evaluate(() => String(window.getSelection())))
      .toBe("Hi Ada, your guest profile is ready.");
    await page.keyboard.type("Welcome aboard!");
    await expect(editing(page)).toHaveText("Welcome aboard!Sign in to see your bookings.");
  });

  test(`Guest welcome: three separate presses 80 ms apart ${how}, with and without a click count, select the paragraph`, async ({
    page,
  }) => {
    await openStayline(page, "guest.welcome");
    for (const counted of [true, false]) {
      await page.keyboard.press("Escape");
      if (open) {
        await clickWord(page, "Sign");
        await expect(editing(page)).toBeFocused();
        // Not a press of the triple-click that follows.
        await page.waitForTimeout(600);
      }
      const { x, y } = await pointAt(page, "profile");
      await page.mouse.move(x, y);
      for (let press = 1; press <= 3; press++) {
        await page.mouse.down(counted ? { clickCount: press } : {});
        await page.waitForTimeout(30);
        await page.mouse.up(counted ? { clickCount: press } : {});
        await page.waitForTimeout(80);
      }
      await expect
        .poll(() => page.evaluate(() => String(window.getSelection())))
        .toBe("Hi Ada, your guest profile is ready.");
      await page.waitForTimeout(600);
    }
  });
}

test("Booking confirmed: edited twice with the mouse, the text unselected after each, says nothing on the canvas or in the review about Stayline's French", async ({
  page,
}) => {
  await openStayline(page, "booking_confirmed");
  const banner = page.getByRole("banner");
  const languageWords = /\b(English|French|Language|translat\w*|locale)\b/i;
  await expect(page.getByRole("button", { name: /^Language/ })).toHaveCount(0);
  for (const [word, added] of [
    ["forward", " Edit one."],
    ["nights", " Edit two."],
  ] as const) {
    await clickWord(page, word);
    await expect(editing(page)).toBeFocused();
    // The block's text is just "Text": no language beside it.
    await expect(editing(page)).toHaveAccessibleName("Text");
    await page.keyboard.press("End");
    await page.keyboard.type(added);
    if (word === "forward") await makeItOurs(page);
    await expect(banner.getByText("Saved", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editing(page)).toHaveCount(0);
    await expect(designer(page)).not.toContainText(languageWords);
    await expect(designer(page)).not.toContainText("old text");
  }
  const review = await openEmailPublish(page, "Booking confirmed");
  await seeWhatChanged(review);
  await expect(review).toContainText("Edit two.");
  await expect(review).not.toContainText(languageWords);
});

test("Guest welcome: the logo and the footer are blocks of the email; a click on the footer opens its text, with the Workspace's details as chips", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
  // The whole email is the design: no header or footer drawn around it.
  await expect(designer(page).getByTestId("email-header")).toHaveCount(0);
  await expect(designer(page).getByTestId("email-footer")).toHaveCount(0);
  const blocks = canvas.locator(":scope > li[aria-label]");
  await expect(blocks).toHaveCount(3);
  await expect(blocks.first().getByRole("img")).toHaveAttribute("src", /\/images\//);
  await expect(blocks.last()).toContainText("You get this email about a stay you booked with");

  await clickWord(page, "booked");
  await expect(editing(page)).toBeFocused();
  const chips = editing(page).locator(".liquid-chip");
  await expect(chips.first()).toHaveText("Metro Suites");
  await expect(chips.nth(1)).toHaveAttribute("title", /500 rue Sainte-Catherine, Montréal/);
});

/** The open text's formatting bar, docked to its block's top edge (below it when there's no room). */
function formattingBar(page: Page) {
  return designer(page).getByRole("toolbar", { name: "Text formatting" });
}

/** Where this ticket's screenshots go, when `LIVERY_E2E_SHOTS` names a folder. */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** A screenshot of `around` and a margin of what's beside it. */
async function shot(page: Page, name: string, around: Locator): Promise<void> {
  if (!SHOTS) return;
  const box = (await around.boundingBox())!;
  const margin = 96;
  const viewport = page.viewportSize()!;
  const x = Math.max(0, box.x - margin);
  const y = Math.max(0, box.y - margin);
  await page.screenshot({
    path: `${SHOTS}/${name}.png`,
    clip: {
      x,
      y,
      width: Math.min(viewport.width - x, box.width + 2 * margin),
      height: Math.min(viewport.height - y, box.height + 2 * margin),
    },
  });
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether two boxes share any pixels. */
function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test("Booking confirmed at 1280 px: a click opens the text with its formatting bar over the block's top edge, the text unmoved; Bold, a heading and a link from the bar, and Insert a field beside Link", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStayline(page, "booking_confirmed");
  const before = await pointAt(page, "forward");
  await page.mouse.click(before.x, before.y);
  await expect(editing(page)).toBeFocused();
  // Nothing moved under the mouse: the bar floats outside the text.
  const after = await pointAt(page, "forward");
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);

  // One bar, with everything, before anything is selected; no bubble and nothing folded.
  const bar = formattingBar(page);
  await expect(bar).toHaveCount(1);
  for (const name of ["Bold", "Italic", "Underline", "Strikethrough", "Link"]) {
    await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(bar.getByRole("button", { name: "Bulleted list" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Numbered list" })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Text style/ })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Alignment/ })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Clear formatting" })).toBeVisible();
  await expect(designer(page).getByText("Select words to format them")).toHaveCount(0);
  await expect(designer(page).getByRole("button", { name: "More formatting" })).toHaveCount(0);
  await expect(designer(page).getByRole("button", { name: "Formatting", exact: true })).toHaveCount(
    0,
  );

  // Above the block, clear of its text and of the block's own Move and Delete tools.
  const block = designer(page).getByRole("group", { name: /^Text "Hi/ });
  const blockBox = (await block.boundingBox())!;
  const barBox = (await bar.boundingBox())!;
  await shot(page, "textbar-1280", block);
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(blockBox.y);
  expect(Math.abs(barBox.x - blockBox.x)).toBeLessThan(2);
  const tools = (await designer(page).getByTestId("move-handles").boundingBox())!;
  expect(overlap(barBox, tools)).toBe(false);
  // The two read as one header: their bottoms line up.
  expect(Math.abs(barBox.y + barBox.height - (tools.y + tools.height))).toBeLessThan(1);

  // Bold on a word selected with the mouse.
  const seeing = await pointAt(page, "seeing");
  await page.mouse.dblclick(seeing.x, seeing.y);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("seeing");
  await mouseClick(page, bar.getByRole("button", { name: "Bold", exact: true }));
  await expect(editing(page).locator("strong")).toHaveText("seeing");
  await expect(bar.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Booking confirmed is Op's email: once that first edit's save is due (400 ms on), a dialog
  // asks whether to make it this workspace's own, and takes the focus. Answered here, before the
  // next edit: on a slower machine it opened over the text style menu, which closed with no heading.
  await makeItOurs(page);
  await expect(editing(page)).toBeFocused();
  // Once saved, "Your version" says more above the designer than "Using Op's email" did: waited
  // for, so the canvas doesn't move down under what's measured below.
  await expect(page.getByRole("region", { name: "From Op" })).toContainText("Your version");

  // A heading from the text style menu, which shows the one the text has.
  await mouseClick(page, bar.getByRole("button", { name: /^Text style/ }));
  const styles = page.getByRole("menu", { name: "Text style" });
  await expect(styles.getByRole("menuitemradio", { name: "Paragraph" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await shot(page, "textbar-1280-style-menu", block);
  await mouseClick(page, styles.getByRole("menuitemradio", { name: "Heading 2" }));
  await expect(styles).toBeHidden();
  await expect(editing(page).locator("h2")).toContainText("we look forward");
  await expect(bar.getByRole("button", { name: /^Text style/ })).toHaveAccessibleName(
    "Text style: Heading 2",
  );

  // A link on selected words, its form under their line: beside them, not over them. The text
  // scrolled to the middle of the window first, as a person does: with "Your version" above the
  // designer the text sits lower, with no room under it for the form (which then goes above the
  // line, as it should).
  await block.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const nights = await pointAt(page, "nights");
  await page.mouse.dblclick(nights.x, nights.y);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("nights");
  await mouseClick(page, bar.getByRole("button", { name: "Link", exact: true }));
  const link = designer(page).getByRole("group", { name: "Link" });
  await expect(link.getByLabel("Link to")).toBeFocused();
  const linkBox = (await link.boundingBox())!;
  const linked = await pointAt(page, "nights");
  expect(linkBox.y).toBeGreaterThan(linked.y);
  expect(linkBox.y - linked.y).toBeLessThan(40);
  await shot(page, "textbar-1280-link", block);
  await page.keyboard.type("https://stayline.example/stay");
  await page.keyboard.press("Enter");
  await expect(link).toHaveCount(0);
  await expect(editing(page).getByRole("link", { name: "nights" })).toHaveAttribute(
    "href",
    "https://stayline.example/stay",
  );

  // Insert a field in the bar, right after Link; nothing hangs under the text.
  const insert = bar.getByRole("button", { name: "Insert a field" });
  const linkButton = (await bar.getByRole("button", { name: "Link", exact: true }).boundingBox())!;
  const insertBox = (await insert.boundingBox())!;
  expect(Math.abs(insertBox.y - linkButton.y)).toBeLessThan(2);
  expect(insertBox.x).toBeGreaterThan(linkButton.x);
  expect(insertBox.x - (linkButton.x + linkButton.width)).toBeLessThan(8);
  await expect(block.getByTestId("text-actions")).toHaveCount(0);
  await mouseClick(page, insert);
  await expect(page.getByRole("menu", { name: "Fields" })).toBeVisible();
});

test("Booking confirmed: just under the page's sticky header there's no room above the text, so its formatting bar is below it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 600 });
  await openStayline(page, "booking_confirmed");
  // In a window this short the text starts below the fold: the card's padding and the
  // paragraph's own space above it are on the canvas, as the email has them (docs/adr/0089,
  // 0090). Brought into view, as a person scrolls to it.
  await designer(page)
    .getByRole("list", { name: "Email", exact: true })
    .getByText("forward", { exact: false })
    .first()
    .scrollIntoViewIfNeeded();
  await clickWord(page, "forward");
  await expect(editing(page)).toBeFocused();
  const bar = formattingBar(page);
  const block = designer(page).getByRole("group", { name: /^Text "Hi/ });
  await expect(bar).toBeVisible();
  await expect(designer(page).getByTestId("format-bar")).not.toHaveAttribute("data-below");

  // The text itself, which the bar sits over: the block's own space is around it, and the
  // paragraph's above its first line (docs/adr/0089).
  const top = (await editing(page).boundingBox())!.y;
  await page.evaluate((y) => {
    // Room to scroll that far, whatever sits below the designer (Plain text shows only with
    // developer details).
    document.body.style.paddingBottom = "400px";
    // Just under where the page's sticky header ends.
    const region = document.querySelector('[aria-label="Email designer"]')!;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const sticky = Number.parseFloat(getComputedStyle(region).getPropertyValue("--designer-top"));
    window.scrollBy(0, y - sticky * rem - 16);
  }, top);
  await expect(designer(page).getByTestId("format-bar")).toHaveAttribute("data-below", "true");
  const blockBox = (await block.boundingBox())!;
  const below = (await bar.boundingBox())!;
  expect(below.y).toBeGreaterThanOrEqual(blockBox.y + blockBox.height);

  const seeing = await pointAt(page, "seeing");
  await page.mouse.dblclick(seeing.x, seeing.y);
  await mouseClick(page, bar.getByRole("button", { name: "Bold", exact: true }));
  await expect(editing(page).locator("strong")).toHaveText("seeing");
});

test("Booking confirmed on Mobile: the formatting bar stays inside the phone's screen, clear of the text; Bold from it on a sentence dragged over with the mouse", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openStayline(page, "booking_confirmed");
  await designer(page).getByRole("button", { name: "Mobile", exact: true }).click();
  const phone = designer(page).getByTestId("phone-frame");
  await expect(phone).toBeVisible();
  await clickWord(page, "forward");
  await expect(editing(page)).toBeFocused();

  const bar = formattingBar(page);
  const block = designer(page).getByRole("group", { name: /^Text "Hi/ });
  const screen = (await phone.locator(":scope > div").boundingBox())!;
  const inside = async () => {
    const box = (await bar.boundingBox())!;
    return (
      box.x >= screen.x &&
      box.x + box.width <= screen.x + screen.width &&
      box.y >= screen.y &&
      box.y + box.height <= screen.y + screen.height
    );
  };
  await expect.poll(inside).toBe(true);
  const barBox = (await bar.boundingBox())!;
  const textBox = (await editing(page).boundingBox())!;
  expect(overlap(barBox, textBox)).toBe(false);
  const tools = (await designer(page).getByTestId("move-handles").boundingBox())!;
  expect(overlap(barBox, tools)).toBe(false);
  // What's under the middle of each of its buttons is that button, not the phone's frame.
  for (const name of ["Text style: Paragraph", "Bold", "Link", "Clear formatting"]) {
    const button = (await bar.getByRole("button", { name, exact: true }).boundingBox())!;
    const hit = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest("button")?.getAttribute("aria-label"),
      { x: button.x + button.width / 2, y: button.y + button.height / 2 },
    );
    expect(hit).toBe(name);
  }
  await shot(page, "textbar-mobile", block);

  // The first sentence, from its first word to the end of its last, dragged over by the mouse.
  const from = await pointAt(page, "Hi");
  const to = await pointAt(page, "nights.");
  await page.mouse.move(from.x - 6, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.move(to.x + 40, to.y, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => String(window.getSelection())))
    .toMatch(/^Hi .*nights\.$/);
  await mouseClick(page, bar.getByRole("button", { name: "Bold", exact: true }));
  await expect(editing(page).locator("strong")).toContainText("Hi");
  await expect(editing(page).locator("strong")).toContainText("nights.");
});

test("Guest welcome: a Divider dragged from the palette onto the text's lower half drops after it, at the + line; dragged by its handle it moves above", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
  const order = () =>
    canvas
      .locator(":scope > li[aria-label]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  await expect
    .poll(order)
    .toEqual([LOGO, 'Text "Hi First name, your guest profile is re…"', FOOTER]);
  // In the middle of the window, so the drag doesn't scroll the page.
  await canvas.evaluate((node) => node.scrollIntoView({ block: "center" }));

  const from = (await designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name: "Divider", exact: true })
    .boundingBox())!;
  const text = (await canvas.locator(":scope > li").nth(1).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  await page.mouse.move(text.x + text.width / 2, text.y + text.height * 0.8, { steps: 12 });
  // The place it goes: the line after the text, with the "+" a click there would use.
  const mark = canvas.getByTestId("drop-here");
  await expect(mark).toBeVisible();
  expect((await mark.boundingBox())!.y).toBeGreaterThan(text.y + text.height / 2);
  await page.mouse.up();
  await expect
    .poll(order)
    .toEqual([LOGO, 'Text "Hi First name, your guest profile is re…"', "Divider", FOOTER]);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  const handle = (await canvas.getByRole("button", { name: "Move Divider" }).boundingBox())!;
  const first = (await canvas.locator(":scope > li").nth(1).boundingBox())!;
  await page.waitForTimeout(150);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 10, { steps: 4 });
  await page.mouse.move(handle.x + handle.width / 2, first.y + 4, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(order)
    .toEqual([LOGO, "Divider", 'Text "Hi First name, your guest profile is re…"', FOOTER]);
});

test("Guest welcome: a block added from the palette shows Move up, Move down and Delete on the canvas, and they work", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
  const order = () =>
    canvas
      .locator(":scope > li[aria-label]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  await clickWord(page, "profile");
  await expect(editing(page)).toBeFocused();
  await designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name: "Spacer", exact: true })
    .click();
  await expect
    .poll(order)
    .toEqual([LOGO, 'Text "Hi First name, your guest profile is re…"', "Spacer", FOOTER]);
  const handles = canvas.getByTestId("move-handles");
  await expect(handles).toHaveCount(1);
  // Icons, each saying what it does on hover: the same tools every block has.
  await expect(handles.getByRole("button", { name: "Move up" })).toHaveAttribute(
    "title",
    "Move up",
  );
  await expect(handles.getByRole("button", { name: "Move down" })).toBeEnabled();
  // A real mouse click, once the toolbar has stopped moving.
  await handles.getByRole("button", { name: "Move up" }).click();
  await expect
    .poll(order)
    .toEqual([LOGO, "Spacer", 'Text "Hi First name, your guest profile is re…"', FOOTER]);
  // Once more, and it's at the top, above the logo: it can't go higher.
  await handles.getByRole("button", { name: "Move up" }).click();
  await expect
    .poll(order)
    .toEqual(["Spacer", LOGO, 'Text "Hi First name, your guest profile is re…"', FOOTER]);
  await expect(handles.getByRole("button", { name: "Move up" })).toBeDisabled();
  // The side panel doesn't repeat them: moving and deleting are on the canvas only.
  const panel = designer(page).getByRole("region", { name: "Properties" });
  await expect(panel.getByRole("button", { name: /^(Move|Delete)/ })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Duplicate Spacer" })).toBeVisible();
  // The toolbar's bin deletes it.
  await handles.getByRole("button", { name: "Delete Spacer" }).click();
  await expect
    .poll(order)
    .toEqual([LOGO, 'Text "Hi First name, your guest profile is re…"', FOOTER]);
});

test("Guest welcome: a chip shows its sample, its words on hover; the sent email is the Inbox view of the canvas's one Desktop / Mobile / Inbox switch", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const chip = designer(page)
    .getByTestId("email-text")
    .filter({ hasText: "guest profile" })
    .locator(".liquid-chip");
  await expect(chip).toHaveText("Ada");
  await expect(chip).toHaveAttribute("title", "First name: example Ada");
  await expect(designer(page)).not.toContainText("Showing Mobile");

  const views = designer(page).getByRole("group", { name: "Preview width" });
  await views.getByRole("button", { name: "Inbox", exact: true }).click();
  await expect(
    designer(page).frameLocator('iframe[title="The opened email, in dark mode"]').locator("body"),
  ).toContainText("Hi Ada, your guest profile is ready.");
  await views.getByRole("button", { name: "Mobile", exact: true }).click();
  // One switch: Mobile is the canvas, at a phone's width.
  await expect(designer(page).getByRole("button", { name: "Mobile", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(designer(page).getByTestId("phone-frame")).toBeVisible();
});

test("the designer opens on Desktop: Mobile stays with the email it was chosen on, not the next one", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const mobile = designer(page).getByRole("button", { name: "Mobile", exact: true });
  const box = (await mobile.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(designer(page).getByTestId("phone-frame")).toBeVisible();
  // Another email, from the list: Desktop.
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Emails/ })
    .click();
  await page.getByRole("link", { name: /^Booking confirmed/ }).click();
  await expect(designer(page).getByRole("list", { name: "Email", exact: true })).toBeVisible();
  await expect(
    designer(page).getByRole("button", { name: "Desktop", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(designer(page).getByTestId("phone-frame")).toHaveCount(0);
});

test("Guest welcome: a paragraph made bold reads in Compare as made bold, its words bold and highlighted; each edit says who made it", async ({
  page,
}) => {
  await openStayline(page, "guest.welcome");
  const { x, y } = await pointAt(page, "bookings");
  await page.mouse.click(x, y, { clickCount: 3 });
  await expect
    .poll(() => page.evaluate(() => String(window.getSelection())))
    .toBe("Sign in to see your bookings.");
  await mouseClick(page, formattingBar(page).getByRole("button", { name: "Bold", exact: true }));
  await page.keyboard.press("Escape");
  await designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name: "Divider", exact: true })
    .click();
  await designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name: "Spacer", exact: true })
    .click();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  await (await changesItem(page, "See what changed")).click();
  const compare = page.getByRole("dialog", { name: "Your draft beside what recipients get now" });
  const made = compare
    .getByRole("listitem")
    .filter({ hasText: 'Made "Sign in to see your…" bold' });
  await expect(made).toBeVisible();
  const marked = made.locator("dd").last().locator("mark");
  await expect(marked.first()).toBeVisible();
  await expect(made.locator("dd").last().locator("strong").first()).toHaveCSS("font-weight", "700");
  await expect(made.locator("dd").first().locator("mark")).toHaveCount(0);
  // The design's edits, each with who made it and when.
  for (const edit of ["Added a divider", "Added a spacer"]) {
    await expect(compare.getByRole("listitem").filter({ hasText: edit })).toContainText("(you)");
  }
  await expect(made).toContainText("(you)");
});
