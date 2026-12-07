import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Where each page sits in the navigation: its own link, a tab under Settings, or a tab under
 * Settings › Developer.
 */
const SECTION_OF: Record<string, "Settings" | "Developer" | undefined> = {
  Fields: "Settings",
  People: "Settings",
  Sending: "Settings",
  Keys: "Settings",
  Versions: "Developer",
  "Publish requests": "Developer",
  Alerts: "Developer",
  "Audit log": "Developer",
  "Connected assistants": "Developer",
  Advanced: "Developer",
};

/** What the navigation calls a page now, by the name tests knew it by. */
const NAV_NAMES: Record<string, string> = {
  Theme: "Brand",
  Details: "Fields",
  Layout: "Layout code",
  Members: "People",
  General: "Advanced",
};

/**
 * Settings tabs listed only with "Show developer details" on (Keys also while an app sends the
 * emails). The Layout code has no link: it's reached by its address.
 */
const DEVELOPER_TABS = new Set(["Keys", "Developer"]);

/**
 * Turns "Show developer details" on (or off), from the menu under your email under the navigation: the Layout
 * code, Slot names, the HTML view and the developers' Settings tabs show only with it on.
 */
export async function showDeveloperDetails(page: Page, on = true): Promise<void> {
  const toggle = await developerSwitch(page);
  const address = page.url();
  if ((await toggle.getAttribute("aria-checked")) !== String(on)) await toggle.click();
  // Switched off on a developers' page, the page changes and the menu closes: opened again.
  await expect(await developerSwitch(page)).toHaveAttribute("aria-checked", String(on));
  await page.keyboard.press("Escape");
  // Switching them off leaves a developers' page for the nearest managers' one (dead-ends.spec.ts).
  // A test that switched them off there goes on with that page, which still opens by its address.
  if (!on && page.url() !== address) {
    await page.goto(address);
    await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  }
}

/** The "Show developer details" switch, in the menu under your email under the navigation, opened. */
export async function developerSwitch(page: Page) {
  const nav = page.getByRole("navigation", { name: "Main" });
  const toggle = nav.getByRole("menuitemcheckbox", { name: "Show developer details" });
  if (!(await toggle.isVisible())) await nav.getByRole("button", { name: /^You\b/ }).click();
  await expect(toggle).toBeVisible();
  return toggle;
}

/** Opens a page from the navigation: a link in the sidebar, or a tab under its section. */
export async function goTo(page: Page, given: string): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" });
  if (given === "Layout") {
    await showDeveloperDetails(page);
    const workspaceId = /\/w\/([^/]+)/.exec(new URL(page.url()).pathname)?.[1];
    if (!workspaceId) throw new Error("Not in a workspace");
    await page.goto(`/w/${workspaceId}/layout`);
    return;
  }
  const name = NAV_NAMES[given] ?? given;
  const section = SECTION_OF[name];
  if (!section) {
    await nav.getByRole("link", { name: new RegExp(`^${name}\\b`) }).click();
    return;
  }
  await nav.getByRole("link", { name: /^Settings/ }).click();
  const settings = page.getByRole("navigation", { name: "Settings", exact: true });
  await expect(settings).toBeVisible();
  // A developers' tab is listed with developer details on: they go on to reach it, and back off
  // once its page is open (`showDeveloperDetails` opens it again by its address, where it works
  // either way).
  const tabName = section === "Developer" ? "Developer" : name;
  let switched = false;
  if (DEVELOPER_TABS.has(tabName)) {
    const listed = settings.getByRole("link", { name: tabName, exact: true });
    if (!(await listed.isVisible())) {
      await showDeveloperDetails(page);
      switched = true;
    }
    await expect(listed).toBeVisible();
  }
  let opened: Locator;
  if (section === "Developer") {
    await settings.getByRole("link", { name: "Developer", exact: true }).click();
    const developer = page.getByRole("navigation", { name: "Developer", exact: true });
    await expect(developer).toBeVisible();
    opened = developer.getByRole("link", { name: new RegExp(`^${name}`) });
  } else {
    opened = settings.getByRole("link", { name: new RegExp(`^${name}`) });
  }
  await opened.click();
  if (switched) {
    await expect(opened).toHaveAttribute("aria-current", "page");
    await showDeveloperDetails(page, false);
  }
}

/** The tab for a page under Settings (or Settings › Developer), once it's open. */
export function tab(page: Page, given: string) {
  const name = NAV_NAMES[given] ?? given;
  const section = SECTION_OF[name] ?? "Settings";
  return page
    .getByRole("navigation", { name: section, exact: true })
    .getByRole("link", { name: new RegExp(`^${name}`) });
}

/** A Template's name as the editor shows it: `booking.confirmed` → "Booking confirmed". */
export function templateTitle(key: string): string {
  const words = key.replace(/[._]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Opens a Template from the Templates list, where it's listed by name. */
export async function openTemplateNamed(page: Page, key: string): Promise<void> {
  await goTo(page, "Emails");
  await page
    .getByRole("main")
    .getByRole("link", { name: new RegExp(`^${templateTitle(key)}`) })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Opens a Brand section ("Sender") if it's folded. */
export async function openSection(page: Page, title: string): Promise<void> {
  const section = page
    .locator("details")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  if ((await section.getAttribute("open")) === null) await section.locator("summary").click();
}

/** Opens a field's "⋯" menu (`name` as the menu names it: "Footer", "the body text"). */
export async function fieldMenu(page: Page, name: string) {
  await page.getByRole("button", { name: `Options for ${name}`, exact: true }).click();
  const menu = page.getByRole("menu", { name: `Options for ${name}`, exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * A colour field shows its colour in words (Brand, the designer): a click on them opens its
 * code to type in. Already open, nothing happens.
 */
export async function openColour(scope: Page | Locator, label: string): Promise<void> {
  const field = scope.getByLabel(label, { exact: true });
  if ((await field.evaluate((element) => element.tagName)) === "BUTTON") await field.click();
}

/** Removes a field's value from its menu (its confirm still to press: "Remove"). */
export async function resetField(page: Page, name: string): Promise<void> {
  const menu = await fieldMenu(page, name);
  await menu.getByRole("menuitem", { name: new RegExp(`^Remove this value: `) }).click();
}

/**
 * A text field shown as rich text (such as the body), switched to its HTML, where `fill`
 * writes the stored string itself and `toHaveValue` reads it.
 */
export async function htmlOf(page: Page, label: string) {
  const textarea = page
    .locator(`textarea[aria-labelledby]`)
    .and(page.getByRole("textbox", { name: label, exact: true }));
  if (await textarea.isVisible()) return textarea;
  const rich = page
    .locator('[contenteditable="true"], [aria-readonly="true"]')
    .and(page.getByRole("textbox", { name: label, exact: true }));
  await expect(rich).toBeVisible();
  await showDeveloperDetails(page);
  // The HTML toggle is the rich text's own: in the same field, beside its toolbar (on the canvas,
  // the formatting bar's last control, shown while the text has the focus).
  const field = page.locator("div.relative").filter({ has: rich }).last();
  const toggle = field.getByRole("button", { name: "HTML", exact: true });
  if (!(await toggle.isVisible())) await rich.click();
  await toggle.click();
  await expect(textarea).toBeVisible();
  return textarea;
}

/**
 * The email's body text on the designer's canvas (its first text block, after the logo), opened
 * for editing in place: a Template's body is a design (ADR 0049).
 */
export async function bodyText(page: Page): Promise<Locator> {
  const designer = page.getByRole("region", { name: "Email designer" });
  const editor = designer.getByRole("textbox", { name: "Text", exact: true });
  if (await editor.isVisible()) return editor;
  const block = designer
    .getByRole("list", { name: "Email", exact: true })
    .locator(':scope > li[aria-label^="Text"]')
    .first();
  await block
    .getByRole("button", { name: /^Text / })
    .first()
    .click();
  await expect(editor).toBeVisible();
  return editor;
}

/** The body text's HTML view (with developer details on), where `fill` writes the stored string. */
export async function bodyHtml(page: Page): Promise<Locator> {
  await bodyText(page);
  return htmlOf(page, "Text");
}

/** The rich text box named `label` (such as the body). */
export function richText(page: Page, label: string) {
  return page.getByRole("textbox", { name: label, exact: true });
}

/** Inserts a variable, by its name ("Booking date"), from the nth "Insert a field" picker on the page. */
export async function insertVariable(page: Page, variable: string, picker = 0): Promise<void> {
  await page.getByRole("button", { name: "Insert a field" }).nth(picker).click();
  await page
    .getByRole("menu", { name: "Fields" })
    .getByRole("menuitem", { name: `Insert ${variable}` })
    .click();
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * An item of an email's ⋯ menu, opened: its changes ("See what changed", "Go back to the live
 * version", "History"), "Fields", "Send from your app" and the rest.
 */
export async function changesItem(page: Page, name: string) {
  await openEmailMenu(page);
  return page
    .getByRole("menu", { name: "More for this email" })
    .getByRole("menuitem", { name: new RegExp(`^${escaped(name)}`) });
}

/**
 * Opens an email's dialog from its ⋯ menu ("Fields", "Send from your app", which the
 * menu offers developers, so developer details go on for it).
 */
export async function openFromEmailMenu(page: Page, item: string): Promise<Locator> {
  if (item === "Send from your app") await showDeveloperDetails(page);
  const dialog = page.getByRole("dialog", { name: item });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await mouseClick(page, await changesItem(page, item));
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  return dialog;
}

/** Opens the Layout's code (folded away by default) and returns its MJML field. */
export async function layoutCode(page: Page) {
  await showDeveloperDetails(page);
  const field = page.getByLabel("Layout MJML");
  if (!(await field.isVisible())) {
    await page.locator("summary").filter({ hasText: "Layout code" }).click();
  }
  await expect(field).toBeVisible();
  return field;
}

/** The header's word for the open page's changes that aren't live: "3 changes not live yet". */
export const WAITING = /\d+ changes? not live yet|Not published yet/;

/**
 * Whether the open page (an email, Brand, Settings › Details) is live, in the header: "Live", or
 * "3 changes not live yet". Other pages have none.
 */
export function pageState(page: Page): Locator {
  return page
    .getByRole("banner")
    .getByText(
      /^(Live|Brand is live|Your fields are live|Section is live|\d+ changes? not live yet|Not published yet)$/,
    );
}

/** The switcher at the top: it names where you are ("Workspace: Acme. Switch"). */
export function switcher(page: Page): Locator {
  return page
    .getByRole("banner")
    .getByRole("button", { name: /^(Workspace|Account): .*\. Switch$/ });
}

/**
 * Opens an email's ⋯ menu with the mouse. The header's buttons settle as the page loads (counts,
 * Send once your role is known) and can wrap to another row, so the click is aimed again if the
 * menu didn't open.
 */
export async function openEmailMenu(page: Page): Promise<void> {
  const more = page.getByRole("button", { name: "More for this email" });
  await expect(async () => {
    if (!(await page.getByRole("menu").isVisible())) {
      await more.scrollIntoViewIfNeeded();
      await mouseClick(page, more);
    }
    await expect(page.getByRole("menu")).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/**
 * Opens `dialog` with a mouse click on `button` in an email's header, aiming again if the header
 * moved under the mouse (its buttons wrap beside the preview and settle as the page loads).
 */
export async function openFromHeader(page: Page, button: Locator, dialog: Locator): Promise<void> {
  await expect(async () => {
    if (!(await dialog.isVisible())) await mouseClick(page, button);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/**
 * A Box's or Columns' name is a tab over the block's top edge, shown
 * while the pointer is in the block: moves the mouse into the block `name` belongs to, as a
 * person does before reaching for it. Anything else is left as it is.
 */
export async function pointAtBlockOf(page: Page, name: Locator): Promise<void> {
  const nameTab = name.locator('xpath=ancestor::*[@data-testid="block-tab"]');
  if ((await nameTab.count()) === 0 || (await nameTab.getAttribute("data-shown")) !== null) return;
  const block = name.locator("xpath=ancestor::li[@data-element][1]");
  await block.scrollIntoViewIfNeeded();
  const box = await block.boundingBox();
  if (!box) throw new Error("No block to point at");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(nameTab).toHaveAttribute("data-shown", "true");
}

/**
 * The point `measure` gives once the page holds still: measured again two frames later until it
 * comes out the same. For aiming at what no Locator covers, such as one word of a text, the way
 * `mouseClick` aims at an element (a canvas reflowing after the window was resized to a phone's
 * width would otherwise move the word between the aim and the click).
 */
export async function steadyPoint(
  page: Page,
  measure: () => Promise<{ x: number; y: number }>,
): Promise<{ x: number; y: number }> {
  let point = await measure();
  // Up to two seconds, as `mouseClick` waits; after that it's aimed where it is.
  for (const until = Date.now() + 2000; Date.now() < until;) {
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    const now = await measure();
    if (now.x === point.x && now.y === point.y) return now;
    point = now;
  }
  return point;
}

/**
 * Clicks the middle of `target` with the mouse, as a person aims: once it holds still under the
 * pointer. A page still settling (a list above it loading, a panel closing, a dialog growing as
 * its checks come in) would otherwise move it between the aim and the click, more often the
 * busier the machine.
 */
export async function mouseClick(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  // Out of the window, or under the page's sticky header or the Blocks bar: scrolled to the
  // middle first, as a person scrolls to what they reach for.
  const reachable = await target.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (y < 0 || y > window.innerHeight || x < 0 || x > window.innerWidth) return false;
    const under = document.elementFromPoint(x, y);
    return under !== null && (node.contains(under) || under.contains(node));
  });
  if (!reachable) await target.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await pointAtBlockOf(page, target);
  let point = await middleOf(target);
  // Up to two seconds; after that it's clicked where it is, as before.
  for (const until = Date.now() + 2000; Date.now() < until;) {
    await page.mouse.move(point.x, point.y);
    // Under the pointer two frames after it arrived, and still there.
    const under = await target.evaluate(
      (node) =>
        new Promise<boolean>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done(node.matches(":hover")))),
        ),
    );
    const now = await middleOf(target);
    if (under && now.x === point.x && now.y === point.y) break;
    point = now;
  }
  await page.mouse.click(point.x, point.y);
}

async function middleOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to click");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/**
 * Switches with the mouse, from the switcher, to a Workspace or (`account`) the Account area,
 * and waits for it to open.
 */
export async function switchTo(page: Page, name: string, account = false): Promise<void> {
  await mouseClick(page, switcher(page));
  const choice = page
    .getByRole("menu", { name: "Switch" })
    .getByRole("menuitemradio", { name: new RegExp(`^${name}`) });
  await mouseClick(page, choice);
  await expect(switcher(page)).toHaveAccessibleName(
    `${account ? "Account" : "Workspace"}: ${name}. Switch`,
  );
}

/** The email as it's sent, in the designer's Inbox view: the opened email's frame. */
export const SENT_EMAIL = 'iframe[title="The opened email, in dark mode"]';

/** The designer's one Desktop / Mobile / Inbox switch (#80). */
function views(page: Page): Locator {
  return page
    .getByRole("region", { name: "Email designer" })
    .getByRole("group", { name: "Preview width" });
}

/**
 * Shows the email as it's sent, compiled with the example details: the designer's Inbox view,
 * in the canvas's place. Gives back its frame.
 */
export async function showSentEmail(page: Page) {
  await views(page).getByRole("button", { name: "Inbox", exact: true }).click();
  await expect(page.locator(SENT_EMAIL)).toBeVisible();
  // The email from the last visit shows while the drafts as they are now compile: not that one.
  await expect(
    page.getByRole("region", { name: "Email designer" }).locator('[aria-busy="true"]'),
  ).toHaveCount(0);
  await expect(page.locator(SENT_EMAIL)).toBeVisible();
  return page.frameLocator(SENT_EMAIL);
}

/** Back from the Inbox view to the canvas, on Desktop. */
export async function backToCanvas(page: Page): Promise<void> {
  await views(page).getByRole("button", { name: "Desktop", exact: true }).click();
}

/**
 * After "Create workspace" in the Account area: the page stays there and says it's made; its
 * "open it" link opens the new workspace.
 */
export async function openMadeWorkspace(page: Page, name: string): Promise<void> {
  const made = page.getByRole("status").filter({ hasText: `Created ${name}` });
  await mouseClick(page, made.getByRole("link", { name: "open it" }));
}

/**
 * The first edit to an email from the Account asks first (#82): makes it this workspace's own
 * version, so the edit saves.
 */
export async function makeItOurs(page: Page): Promise<void> {
  await mouseClick(page, page.getByRole("button", { name: "Make it my version" }));
  await expect(page.getByRole("button", { name: "Make it my version" })).toHaveCount(0);
}

/**
 * Unfolds "See what changed" in a Publish review: a later publish says its changes in one line,
 * with the full before and after behind it.
 */
export async function seeWhatChanged(review: Locator): Promise<void> {
  const more = review.getByRole("button", { name: "See what changed" });
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
}

/**
 * Adds a language to the open email from its ⋯ menu: finds it by `search` (part of its name) and
 * picks `name`, with the mouse. The email then opens in that language.
 */
export async function addLanguage(page: Page, search: string, name: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Add a language" });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await openEmailMenu(page);
      await mouseClick(page, page.getByRole("menuitem", { name: "Add a language…" }));
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dialog.getByLabel("Find a language").fill(search);
  await mouseClick(page, dialog.getByRole("option", { name, exact: true }));
  await expect(dialog).toBeHidden();
}

/** The open email's "Language" switcher: there once the email has a second language. */
export function languageButton(page: Page): Locator {
  return page.getByRole("button", { name: /^Language:/ });
}

/** The "Language" menu's row for `name`, the menu opened with the mouse if it isn't. */
export async function languageRow(page: Page, name: string): Promise<Locator> {
  const menu = page.getByRole("menu", { name: "Language" });
  if (!(await menu.isVisible())) await mouseClick(page, languageButton(page));
  return menu.getByRole("menuitemradio", { name: new RegExp(`^${name}`) });
}

/** Picks a language the open email has from its "Language" switcher, with the mouse. */
export async function pickLanguage(page: Page, name: string): Promise<void> {
  const button = languageButton(page);
  const menu = page.getByRole("menu", { name: "Language" });
  await expect(async () => {
    if (!(await menu.isVisible())) await mouseClick(page, button);
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass();
  await mouseClick(page, menu.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }));
  await expect(menu).toBeHidden();
}
