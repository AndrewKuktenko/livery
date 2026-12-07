/**
 * The designer's shell as a first-time manager meets it, at 1280 × 860 and on a phone (390 × 844):
 * Undo from anywhere in the designer, Delete on the keyboard, the palette adding at the email's
 * end, what a box's "+" can't take greyed with why, notices beside what was done, a Mobile view at
 * a true phone width, and a phone's Properties as a sheet. Driven with the real mouse and keys.
 */
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { pointAtBlockOf } from "./designer-kit.ts";
import { goTo, mouseClick } from "./ui.ts";

const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

const WIDE = { width: 1280, height: 860 };
const PHONE = { width: 390, height: 844 };

test.use({ viewport: WIDE });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

const HEADING = 'Text "Welcome aboard!"';
const BUTTON = 'Button "Get started"';

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}
function canvas(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}
/** The email's own blocks, in order, by name. */
function blocks(page: Page): Locator {
  return canvas(page).locator(":scope > li[data-element]");
}
function block(page: Page, name: string): Locator {
  return canvas(page).getByRole("button", { name, exact: true });
}
function properties(page: Page): Locator {
  return page.getByRole("region", { name: "Properties" });
}
function palette(page: Page): Locator {
  return designer(page).getByRole("region", { name: "Blocks" });
}
function paletteItem(page: Page, name: string): Locator {
  return palette(page).getByRole("button", { name, exact: true });
}
function views(page: Page): Locator {
  return designer(page).getByRole("group", { name: "Preview width" });
}
function subject(page: Page): Locator {
  return page.getByRole("textbox", { name: "Subject", exact: true });
}
/** The designer's notice about the last thing done. */
function notice(page: Page): Locator {
  return designer(page).getByTestId("designer-notice");
}

/** A made-in-the-editor email from the Welcome design: logo, heading, text, button, box, footer. */
async function openWelcome(page: Page, viewport = WIDE): Promise<SeededPerson> {
  const person = await seedPerson({ Acme: welcome });
  const workspaceId = person.workspaces.Acme!;
  await asPerson(person, workspaceId, "PUT", "/v1/templates/guest_welcome", {
    name: "Warm welcome",
    source: "editor",
    starter: "welcome",
    schema: { type: "object", properties: {} },
    sample: {},
  });
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/guest_welcome`);
  await expect(canvas(page)).toBeVisible();
  // Everything above the canvas loaded, so the canvas stays where a person aims.
  await expect(subject(page)).toHaveText("Welcome aboard!");
  await page.waitForLoadState("networkidle");
  // Signed in at a computer's width, then the window is the phone's.
  if (viewport !== WIDE) {
    await page.setViewportSize(viewport);
    await page.waitForTimeout(200);
  }
  return person;
}

/** Selects a block with a click of the mouse, in the middle of the window. */
async function select(page: Page, name: string): Promise<void> {
  await settled(page);
  await block(page, name).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await pointAtBlockOf(page, block(page, name));
  await mouseClick(page, block(page, name));
}

/** Waits until the page has stopped scrolling (a new block is scrolled to smoothly). */
async function settled(page: Page): Promise<void> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => window.scrollY);
        const still = now === last;
        last = now;
        return still;
      },
      { intervals: [120] },
    )
    .toBe(true);
}

/** Whether the keyboard's focus is on the page itself, on nothing. */
function focusOnPage(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement === document.body);
}

test("M2: after Duplicate in Properties, Ctrl+Z undoes it, Redo brings it back, and the Subject is never rewritten", async ({
  page,
}) => {
  await openWelcome(page);
  // The Subject has an edit of its own, which the browser's undo would take back.
  await subject(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Hello");
  await expect(subject(page)).toHaveText("Welcome aboard! Hello");

  await select(page, BUTTON);
  await mouseClick(page, properties(page).getByRole("button", { name: `Duplicate ${BUTTON}` }));
  await expect(block(page, BUTTON)).toHaveCount(2);
  // The focus is on the copy, in the designer: not on the page.
  expect(await focusOnPage(page)).toBe(false);
  await expect(block(page, BUTTON).nth(1)).toBeFocused();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, BUTTON)).toHaveCount(1);
  await expect(subject(page)).toHaveText("Welcome aboard! Hello");
  expect(await focusOnPage(page)).toBe(false);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(block(page, BUTTON)).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, BUTTON)).toHaveCount(1);
  await expect(subject(page)).toHaveText("Welcome aboard! Hello");
  await shot(page, "B-M2-undo-after-duplicate-1280");
});

test("M2: with the focus nowhere in particular, Ctrl+Z still undoes the design; in the Subject it undoes the Subject", async ({
  page,
}) => {
  await openWelcome(page);
  await subject(page).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Hello");
  await select(page, "Divider");
  await page.keyboard.press("Delete");
  await expect(block(page, "Divider")).toHaveCount(0);

  // A click on the page beside the designer: the focus is on nothing.
  const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
  await page.mouse.click(title.x + title.width + 60, title.y + title.height / 2);
  expect(await focusOnPage(page)).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, "Divider")).toHaveCount(1);
  await expect(subject(page)).toHaveText("Welcome aboard! Hello");

  // In the Subject, the same keys are the Subject's own.
  await subject(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(subject(page)).not.toHaveText("Welcome aboard! Hello");
  await expect(block(page, "Divider")).toHaveCount(1);
  await expect(designer(page).getByRole("button", { name: "Redo" })).toBeEnabled();
});

test("Delete and Backspace remove the selected block, with undo; in a text they only delete letters", async ({
  page,
}) => {
  await openWelcome(page);
  const count = await blocks(page).count();
  await select(page, "Divider");
  await page.keyboard.press("Delete");
  await expect(blocks(page)).toHaveCount(count - 1);
  await expect(block(page, "Divider")).toHaveCount(0);
  // The focus stays in the designer, so the next key is the designer's too.
  expect(await focusOnPage(page)).toBe(false);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block(page, "Divider")).toHaveCount(1);

  await select(page, BUTTON);
  await page.keyboard.press("Backspace");
  await expect(block(page, BUTTON)).toHaveCount(0);
  await expect(blocks(page)).toHaveCount(count - 1);
  await designer(page).getByRole("button", { name: "Undo" }).click();
  await expect(block(page, BUTTON)).toHaveCount(1);

  // A run of blocks, Shift-clicked: both go, and come back together.
  await select(page, BUTTON);
  await page.keyboard.down("Shift");
  await mouseClick(page, block(page, "Divider"));
  await page.keyboard.up("Shift");
  await expect(properties(page)).toContainText("3 blocks");
  await page.keyboard.press("Delete");
  await expect(blocks(page)).toHaveCount(count - 3);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(blocks(page)).toHaveCount(count);

  // In a text on the canvas, Backspace is the text's.
  await select(page, HEADING);
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await expect(editing).toHaveText("Welcome aboard");
  await expect(blocks(page)).toHaveCount(count);
});

test("Delete on a Locked block refuses and says why", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const base = `/v1/accounts/${accounts[0]!.accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", base, { name: "Booking", starter: "blank" });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "PUT", `${base}/${id}/design`, {
    design: {
      version: 1,
      elements: [
        { id: "el_intro", type: "text" },
        { id: "el_rule", type: "divider" },
        { id: "el_close", type: "text" },
      ],
    },
  });
  for (const [element, value] of Object.entries({ el_intro: "Thanks", el_close: "See you" })) {
    await asPerson(owner, "", "PUT", `${base}/${id}/texts/${element}.text`, { value });
  }
  await asPerson(owner, "", "PUT", `${base}/${id}/texts/subject`, { value: "Booked" });
  await asPerson(owner, "", "PUT", `${base}/${id}/locks/el_rule`);
  await asPerson(owner, "", "POST", `${base}/${id}/publish`);
  await expect
    .poll(async () => {
      const response = await asPerson(owner, owner.workspaces.Acme!, "GET", "/v1/templates");
      const { templates } = (await response.json()) as {
        templates: { name: string | null; common: { locked: string[] } | null }[];
      };
      return templates.find((t) => t.name === "Booking")?.common?.locked ?? [];
    })
    .toEqual(["el_rule"]);
  // Acme's own version, so edits here go without asking first.
  await asPerson(
    owner,
    owner.workspaces.Acme!,
    "PUT",
    "/v1/templates/booking/slots/subject/en-US",
    {
      value: "Booked!",
    },
  );
  await signIn(page, owner);
  await goTo(page, "Emails");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Booking/ })
    .click();
  await expect(block(page, "Divider")).toBeVisible();
  await page.waitForLoadState("networkidle");

  await select(page, "Divider");
  await page.keyboard.press("Delete");
  await expect(notice(page)).toContainText(
    /Not deleted: it's locked by .+, and stays in this email\./,
  );
  await expect(block(page, "Divider")).toHaveCount(1);
  await shot(page, "B-delete-locked-refused-1280");
});

test("M10: a palette click with nothing selected adds at the end of the email, selected and in view; the Blocks tip says so", async ({
  page,
}) => {
  await openWelcome(page);
  const count = await blocks(page).count();
  await expect(properties(page)).toContainText("Select a block");
  await mouseClick(page, paletteItem(page, "Divider"));
  await expect(blocks(page)).toHaveCount(count + 1);
  // The email's last block, after the small print: selected, and scrolled into the window.
  const added = blocks(page).last();
  await expect(added).toHaveAttribute("aria-label", "Divider");
  await expect(added.getByRole("button", { name: "Divider", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(added).toBeInViewport({ ratio: 1 });
  await expect(properties(page).getByRole("heading", { name: "Divider" })).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "B-M10-added-at-end-1280");

  await expect(
    palette(page).getByRole("button", { name: "About Blocks" }),
  ).toHaveAccessibleDescription(
    "Click a block to add it after the selected one, or drag it into the email. The + adds one exactly where you click it.",
  );
});

test("M10: a Saved section added with nothing selected goes to the end of the email too, as its dialog says", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: welcome });
  const workspaceId = person.workspaces.Acme!;
  await asPerson(person, workspaceId, "PUT", "/v1/templates/guest_welcome", {
    name: "Warm welcome",
    source: "editor",
    starter: "welcome",
    schema: { type: "object", properties: {} },
    sample: {},
  });
  await asPerson(person, workspaceId, "POST", "/v1/sections", {
    name: "Sign-off",
    content: {
      design: { version: 1, elements: [{ id: "el_signoff", type: "text" }] },
      texts: { "el_signoff.text": { "en-US": "<p>Warm regards, the team</p>" } },
    },
  });
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/guest_welcome`);
  await expect(canvas(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  const count = await blocks(page).count();

  await mouseClick(page, palette(page).getByRole("button", { name: /Sign-off/ }));
  const dialog = page.getByRole("dialog", { name: 'Add "Sign-off"' });
  await expect(dialog).toContainText(
    "It goes below the selected block, or at the end of the email.",
  );
  await dialog.getByRole("button", { name: /^Add/ }).click();
  await expect(blocks(page)).toHaveCount(count + 1);
  await expect(blocks(page).last()).toContainText("Warm regards, the team");
});

test("M8: the + at the end of a box greys what can't go there, with why, and adds what can into the box", async ({
  page,
}) => {
  await openWelcome(page);
  // A block in the box picked: the box's "+" shows at the end of its blocks.
  const inBox = canvas(page).getByRole("button", { name: /^Text "Three things/ });
  await inBox.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await mouseClick(page, inBox);
  // Its text open for typing, as a person sees it before reaching for the "+".
  await expect(canvas(page).getByRole("textbox", { name: "Text", exact: true })).toBeFocused();
  const add = canvas(page)
    .getByRole("list", { name: "Box", exact: true })
    .getByRole("button", { name: /^Add a block here, at position \d+ in Box/ })
    .last();
  await expect(add).toHaveCSS("opacity", "1");
  await mouseClick(page, add);
  const menu = page.getByRole("menu", { name: "Add a block here" });

  // A box can't hold a box: greyed, with the reason on it; a text can go there.
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: /^Box/ })).toContainText(
    "A box can't go inside another box",
  );
  await expect(menu.getByRole("menuitem", { name: "Text", exact: true })).toBeEnabled();
  await expect(menu.getByRole("menuitem", { name: "Columns", exact: true })).toBeEnabled();
  await shot(page, "B-M8-adding-here-1280");

  // The text goes into the box, at its end; the palette's Box is never greyed for it.
  const held = canvas(page).getByTestId("section-box").locator("li[data-element]");
  const before = await held.count();
  await mouseClick(page, menu.getByRole("menuitem", { name: "Text", exact: true }));
  await expect(held).toHaveCount(before + 1);
  await expect(paletteItem(page, "Box")).toBeEnabled();
});

test("M8: why a block went elsewhere is a notice by the palette's block, gone after a few seconds", async ({
  page,
}) => {
  await openWelcome(page);
  // A block in the box selected: a new box can't go beside it, in the box.
  const inBox = canvas(page).getByRole("button", { name: /^Text "Three things/ });
  await inBox.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await mouseClick(page, inBox);
  const item = (await paletteItem(page, "Box").boundingBox())!;
  await mouseClick(page, paletteItem(page, "Box"));
  await expect(notice(page)).toHaveText(
    "A box can't go inside another box. The new Box block was added below Box instead.",
  );
  const said = (await notice(page).boundingBox())!;
  expect(Math.abs(said.y - (item.y + item.height / 2))).toBeLessThan(60);
  // Inside the window, whole.
  expect(said.x).toBeGreaterThanOrEqual(0);
  expect(said.x + said.width).toBeLessThanOrEqual(WIDE.width);
  await shot(page, "B-M8-notice-by-palette-1280");
  await expect(notice(page)).toHaveText("", { timeout: 12_000 });
});

test("M12 at 1280: Mobile shows the email at a phone's width, the same room on both sides, nothing cut off, handles outside the phone", async ({
  page,
}) => {
  await openWelcome(page);
  await mouseClick(page, views(page).getByRole("button", { name: "Mobile", exact: true }));
  const screen = (await designer(page).getByTestId("phone-screen").boundingBox())!;
  const frame = (await designer(page).getByTestId("phone-frame").boundingBox())!;
  expect(Math.round(screen.width)).toBe(375);

  // The card fills the phone's screen, and each block has the same room left and right.
  const card = (await designer(page).getByTestId("email-body").boundingBox())!;
  expect(Math.round(card.x)).toBe(Math.round(screen.x));
  expect(Math.round(card.width)).toBe(375);
  for (const name of [HEADING, BUTTON, "Divider"]) {
    const box = (await block(page, name).boundingBox())!;
    const left = box.x - screen.x;
    const right = screen.x + screen.width - (box.x + box.width);
    expect(Math.abs(left - right), name).toBeLessThanOrEqual(1);
    expect(left, name).toBeGreaterThanOrEqual(0);
  }
  // A Box's own band too: it isn't pushed aside for a handle that stands outside the phone.
  const band = (await canvas(page).getByTestId("section-box").boundingBox())!;
  expect(
    Math.abs(band.x - screen.x - (screen.x + screen.width - band.x - band.width)),
  ).toBeLessThanOrEqual(1);
  await canvas(page)
    .getByTestId("section-box")
    .evaluate((node) => node.scrollIntoView({ block: "center" }));
  await shot(page, "B-M12-mobile-box-1280");

  // Pointed at, a block's drag handle shows left of the phone, whole, and still drags.
  await block(page, BUTTON).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await block(page, BUTTON).hover();
  const handle = canvas(page).getByRole("button", { name: `Move ${BUTTON}`, exact: true });
  await expect(handle).toBeVisible();
  const grip = (await handle.boundingBox())!;
  const now = (await designer(page).getByTestId("phone-frame").boundingBox())!;
  expect(grip.x + grip.width).toBeLessThanOrEqual(now.x);
  expect(grip.x).toBeGreaterThan((await designer(page).boundingBox())!.x);
  const shown = await handle.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  });
  expect(shown).toBe(true);
  // The pointer reaches it across the phone's edge without it going away.
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2, { steps: 12 });
  await expect(handle).toHaveCSS("opacity", "1");
  await shot(page, "B-M12-mobile-1280");
  expect(frame.x).toBeGreaterThan(0);

  // Dragged by that handle above the heading, it moves there.
  const target = (await block(page, HEADING).boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(grip.x + 14, grip.y + 14, { steps: 4 });
  await page.mouse.move(target.x + target.width / 2, target.y + 4, { steps: 12 });
  await page.mouse.up();
  await expect(blocks(page).nth(1)).toHaveAttribute("aria-label", BUTTON);
});

test("M12 and the phone's views at 390: one Email view at the phone's own width, nothing cut off, and Inbox", async ({
  page,
}) => {
  await openWelcome(page, PHONE);
  // Arranging needs a wider screen: one canvas view, not a Desktop and a Mobile that look alike.
  await expect(views(page).getByRole("button")).toHaveText(["Email", "Inbox"]);
  await expect(views(page).getByRole("button", { name: "Email" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(designer(page).getByTestId("phone-frame")).toHaveCount(0);

  const card = (await designer(page).getByTestId("email-body").boundingBox())!;
  // The same room on both sides of the window, and every block whole inside the card.
  expect(Math.abs(card.x - (PHONE.width - card.x - card.width))).toBeLessThanOrEqual(1);
  for (const item of await blocks(page).all()) {
    const box = (await item.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
  }
  const heading = (await block(page, HEADING).boundingBox())!;
  expect(
    Math.abs(heading.x - card.x - (card.x + card.width - heading.x - heading.width)),
  ).toBeLessThanOrEqual(1);
  // A Box and the text in it: with no handles here, nothing is indented for one.
  const band = (await canvas(page).getByTestId("section-box").boundingBox())!;
  expect(
    Math.abs(band.x - card.x - (card.x + card.width - band.x - band.width)),
  ).toBeLessThanOrEqual(1);
  const inBand = (await canvas(page)
    .getByRole("button", { name: /^Text "Three things/ })
    .boundingBox())!;
  expect(
    Math.abs(inBand.x - band.x - (band.x + band.width - inBand.x - inBand.width)),
  ).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await block(page, HEADING).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await shot(page, "B-M12-email-390");

  await views(page).getByRole("button", { name: "Inbox" }).click();
  await expect(views(page).getByRole("button", { name: "Inbox" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(designer(page)).toContainText("Switch to Email to edit.");
  // Nothing to change beside the inbox: no Properties under it.
  await expect(properties(page)).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await page.waitForLoadState("networkidle");
  await views(page).evaluate((node) => node.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -80));
  await shot(page, "B-views-inbox-390");
  await views(page).getByRole("button", { name: "Email" }).click();
  await expect(canvas(page)).toBeVisible();
});

test("M13 at 390: a tapped block's Properties open as a sheet at the bottom, the block in sight above it; Close and Escape close it", async ({
  page,
}) => {
  await openWelcome(page, PHONE);
  await block(page, BUTTON).evaluate((node) => node.scrollIntoView({ block: "end" }));
  await mouseClick(page, block(page, BUTTON));

  const sheet = properties(page);
  await expect(sheet).toBeInViewport({ ratio: 1 });
  await expect(sheet.getByRole("heading", { name: BUTTON })).toBeVisible();
  const close = sheet.getByRole("button", { name: "Close Properties" });
  await expect(close).toBeVisible();
  const box = (await sheet.boundingBox())!;
  // At the window's bottom, across it, and no more than about half of it.
  expect(Math.round(box.y + box.height)).toBe(PHONE.height);
  expect(box.x).toBe(0);
  expect(box.width).toBe(PHONE.width);
  expect(box.height).toBeLessThanOrEqual(PHONE.height * 0.46);
  // The block it's about is whole above it.
  const tapped = (await block(page, BUTTON).boundingBox())!;
  expect(tapped.y + tapped.height).toBeLessThanOrEqual(box.y);
  expect(tapped.y).toBeGreaterThan(56);
  await shot(page, "B-M13-sheet-390");

  // Close: the sheet goes, the block stays selected, and a button brings the sheet back.
  await mouseClick(page, close);
  await expect(sheet).toBeHidden();
  await expect(block(page, BUTTON)).toHaveAttribute("aria-pressed", "true");
  const back = designer(page).getByRole("button", { name: `Properties of ${BUTTON}` });
  await expect(back).toBeInViewport({ ratio: 1 });
  await shot(page, "B-M13-sheet-closed-390");
  await mouseClick(page, back);
  await expect(sheet).toBeInViewport({ ratio: 1 });

  // Escape closes it too.
  await sheet.getByRole("button", { name: "Close Properties" }).focus();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();

  // What it holds can be changed here: the button's label, typed in the sheet.
  await mouseClick(page, block(page, BUTTON));
  await expect(sheet).toBeInViewport({ ratio: 1 });
  const label = sheet.getByRole("textbox", { name: "Button label" });
  await expect(label).toBeEditable();
  await label.fill("Start now");
  await expect(block(page, 'Button "Start now"')).toBeVisible();
  await mouseClick(page, sheet.getByRole("button", { name: "Close Properties" }));
  await expect(sheet).toBeHidden();
});

test("M13 at 390: a text is typed on the canvas with nothing over it: no sheet, and no button for one", async ({
  page,
}) => {
  await openWelcome(page, PHONE);
  await block(page, HEADING).evaluate((node) => node.scrollIntoView({ block: "center" }));
  await mouseClick(page, block(page, HEADING));
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeFocused();
  // Its look is arranged on a wider screen: no panel of fields that can't be changed here.
  await expect(properties(page)).toBeHidden();
  await expect(designer(page).getByRole("button", { name: /^Properties of/ })).toHaveCount(0);
  await page.keyboard.press("End");
  await page.keyboard.type(" Hi");
  await expect(editing).toHaveText("Welcome aboard! Hi");
  // Nothing of the designer's is fixed over the window's lower half, where the text may be.
  const covered = await page.evaluate(() => {
    const at = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 24);
    return at?.closest('[aria-label="Properties"]') !== null && at !== null
      ? "Properties"
      : at && getComputedStyle(at).position === "fixed"
        ? "fixed"
        : "";
  });
  expect(covered).toBe("");
  await shot(page, "B-M13-text-no-sheet-390");
  // From a text to a button: the button's sheet opens.
  await page.keyboard.press("Escape");
  await mouseClick(page, block(page, BUTTON));
  await expect(properties(page)).toBeInViewport({ ratio: 1 });
  await mouseClick(page, properties(page).getByRole("button", { name: "Close Properties" }));

  // A box has no words of its own, only a look, which is arranged on a wider screen: tapped, it's
  // selected, with no sheet of greyed fields and no button for one.
  const box = block(page, "Box");
  await box.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await pointAtBlockOf(page, box);
  await mouseClick(page, box);
  await expect(box).toHaveAttribute("aria-pressed", "true");
  await expect(properties(page)).toBeHidden();
  await expect(designer(page).getByRole("button", { name: /^Properties of/ })).toHaveCount(0);
});

test("Inbox view: no Blocks and no Properties beside it, and the preview has the room", async ({
  page,
}) => {
  await openWelcome(page);
  const before = (await designer(page).getByTestId("canvas-frame").boundingBox())!;
  await mouseClick(page, views(page).getByRole("button", { name: "Inbox", exact: true }));
  await expect(palette(page)).toHaveCount(0);
  await expect(properties(page)).toBeHidden();
  const note = designer(page).getByText("Switch to Desktop or Mobile to edit.");
  await expect(note).toBeVisible();
  // The preview's column starts at the designer's edge, and is wider than the canvas was (the
  // Blocks are across the canvas's top at 1280, docs/adr/0097, so it's Properties' room).
  const room = (await note.boundingBox())!;
  const whole = (await designer(page).boundingBox())!;
  expect(room.x - whole.x).toBeLessThan(20);
  const column = (await note.locator("xpath=../..").boundingBox())!;
  expect(column.width).toBeGreaterThan(before.width + 200);
  await page.waitForLoadState("networkidle");
  await shot(page, "B-inbox-view-1280");

  await mouseClick(page, views(page).getByRole("button", { name: "Desktop", exact: true }));
  await expect(palette(page)).toBeVisible();
  await expect(properties(page)).toBeVisible();
});

test("the palette at 1280: Conditional block is on one line", async ({ page }) => {
  await openWelcome(page);
  await mouseClick(page, palette(page).locator("summary").filter({ hasText: "Advanced" }));
  const conditional = paletteItem(page, "Conditional block");
  await expect(conditional).toBeVisible();
  const one = (await paletteItem(page, "Text").boundingBox())!;
  const box = (await conditional.boundingBox())!;
  expect(box.height).toBe(one.height);
  // Its "i" is beside it, inside the palette.
  const about = (await palette(page)
    .getByRole("button", { name: "About Conditional block" })
    .boundingBox())!;
  const side = (await palette(page).boundingBox())!;
  expect(about.x + about.width).toBeLessThanOrEqual(side.x + side.width);
  expect(Math.abs(about.y + about.height / 2 - (box.y + box.height / 2))).toBeLessThan(2);
  await shot(page, "B-palette-conditional-1280");
});
