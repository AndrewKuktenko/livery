/**
 * The designer as a manager meets it (#80): at 1280 × 860 the email's design is in view first,
 * under a compact strip of its subject and preview text; a block's drag handle and a row's name
 * show only while it's pointed at or selected; sizes are named, not pixels; and in a common
 * email an Admin locks a block from its toolbar. Driven with the real mouse.
 */
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, seedPerson, signIn, signInWithLink, joinAs, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** The window as the person sees it. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.use({ viewport: { width: 1280, height: 860 } });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

function canvas(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page): Locator {
  return page.getByRole("region", { name: "Properties" });
}

/** A made-in-the-editor email from the Welcome design: logo, heading, text, button, footer. */
async function seedWelcome(): Promise<{ person: SeededPerson; workspaceId: string }> {
  const person = await seedPerson({ Acme: welcome });
  const workspaceId = person.workspaces.Acme!;
  await asPerson(person, workspaceId, "PUT", "/v1/templates/guest_welcome", {
    name: "Warm welcome",
    source: "editor",
    starter: "welcome",
    schema: { type: "object", properties: {} },
    sample: {},
  });
  return { person, workspaceId };
}

test("at 1280 × 860 the design comes first: subject and preview text are one compact strip above it", async ({
  page,
}) => {
  const { person, workspaceId } = await seedWelcome();
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/guest_welcome`);
  await expect(page.getByRole("heading", { level: 1, name: "Warm welcome" })).toBeVisible();

  const strip = page.getByRole("region", { name: "Subject and preview text" });
  await expect(strip.getByRole("textbox", { name: "Subject", exact: true })).toBeVisible();
  await expect(strip.getByRole("textbox", { name: "Preview text", exact: true })).toBeVisible();
  // Two short rows, the picker a mark beside each field.
  expect((await strip.boundingBox())!.height).toBeLessThan(120);
  await expect(strip.getByRole("button", { name: "Insert a field" })).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Body", exact: true })).toHaveCount(0);

  // The canvas, and its first blocks, are in the window without scrolling.
  const first = canvas(page).locator(":scope > li").first();
  await expect(first).toBeInViewport();
  expect((await first.boundingBox())!.y).toBeLessThan(500);
  await expect(designer(page).getByRole("region", { name: "Blocks" })).toBeInViewport();

  // One preview system: Desktop, Mobile and Inbox, and no second "sent email" dialog.
  const views = designer(page).getByRole("group", { name: "Preview width" });
  await expect(views.getByRole("button")).toHaveText(["Desktop", "Mobile", "Inbox"]);
  await expect(designer(page).getByRole("button", { name: /Preview the sent email/ })).toHaveCount(
    0,
  );
  await shot(page, "canvas-first-1280");

  // A block's drag handle shows only while it's pointed at or selected.
  const heading = canvas(page)
    .getByRole("button", { name: /^Text "Welcome/ })
    .first();
  const grip = canvas(page)
    .getByRole("button", { name: /^Move Text "Welcome/ })
    .first();
  await page.mouse.move(5, 5);
  await expect(grip).toHaveCSS("opacity", "0");
  const box = (await heading.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(grip).toHaveCSS("opacity", "1");
  await shot(page, "handle-on-hover");

  // The inbox shows the email as it's sent, in the canvas's place.
  await mouseClick(page, views.getByRole("button", { name: "Inbox" }));
  await expect(
    designer(page).getByRole("article", { name: "This email in the inbox" }),
  ).toBeVisible();
  await shot(page, "one-preview-inbox");
});

test("block properties name sizes and fonts, and say Link", async ({ page }) => {
  const { person, workspaceId } = await seedWelcome();
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/templates/guest_welcome`);
  const button = canvas(page)
    .getByRole("button", { name: /^Button / })
    .first();
  // Everything above the canvas loaded (the subject, the Brand), so the canvas stays where the
  // click is aimed.
  await expect(button).toBeVisible();
  await page.waitForLoadState("networkidle");
  await button.scrollIntoViewIfNeeded();
  await mouseClick(page, button);
  await expect(properties(page).getByLabel("Link", { exact: true })).toBeVisible();
  await expect(properties(page)).not.toContainText("URL");
  await shot(page, "button-properties");

  const text = canvas(page)
    .getByRole("button", { name: /^Text "We're glad/ })
    .first();
  // The page may still be settling after the scroll: the click is tried until it selects.
  await expect(async () => {
    await text.scrollIntoViewIfNeeded();
    await mouseClick(page, text);
    await expect(properties(page).getByRole("heading", { name: /^Text / })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  const size = properties(page).getByLabel("Text size", { exact: true });
  await expect(size.locator("option")).toHaveText([
    "Normal (default)",
    "Extra small",
    "Small",
    "Large",
    "Extra large",
    "Huge",
    "Custom…",
  ]);
  await size.selectOption({ label: "Large" });
  await expect(
    canvas(page)
      .getByText(/^We're glad/)
      .first(),
  ).toHaveCSS("font-size", "20px");
  const advanced = properties(page).locator("details").filter({ hasText: "Advanced" });
  if ((await advanced.getAttribute("open")) === null) {
    // Below "Choose your font", which the designer asks while the Brand has none.
    await advanced.locator("summary").scrollIntoViewIfNeeded();
    await mouseClick(page, advanced.locator("summary"));
  }
  const font = properties(page).getByLabel("Font", { exact: true });
  await expect(font.locator("option:checked")).toHaveText(/^Brand font/);
  await font.selectOption({ label: "Georgia" });
  await expect(properties(page)).not.toContainText("sans-serif");
  // No field is named in pixels.
  const labels = await properties(page).locator("label, legend").allTextContents();
  expect(labels.filter((label) => /\bpx\b|URL/.test(label))).toEqual([]);
  await shot(page, "text-properties");
});

test("an Admin locks a common email's block from its toolbar, with the mouse, and unlocks it", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };

  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  // The page says how, in one line.
  await expect(designer(page)).toContainText(
    "Select a block and press Lock to keep it the same in every workspace.",
  );
  const footer = canvas(page).getByRole("button", { name: /^Text "You're getting this email/ });
  await footer.scrollIntoViewIfNeeded();
  await mouseClick(page, footer);
  // Its tools move up beside the formatting bar once the text's editor has loaded: aimed at once
  // the bar shows, where they stay.
  await expect(designer(page).getByTestId("format-bar")).toBeVisible();
  const tools = canvas(page).getByRole("toolbar", { name: /^Tools for Text "You're getting/ });
  const lock = tools.getByRole("button", { name: "Lock" });
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await shot(page, "lock-button");
  await mouseClick(page, lock);
  await expect(tools.getByRole("button", { name: "Locked" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const mark = canvas(page).getByRole("img", { name: "Workspaces can't change this" });
  await expect(mark).toHaveCount(1);
  await expect(properties(page)).toContainText("Workspaces can't change this.");
  await shot(page, "locked");

  // Unlocked again with a second click; then locked, and published, a Manager sees the lock.
  await mouseClick(page, tools.getByRole("button", { name: "Locked" }));
  await expect(mark).toHaveCount(0);
  await mouseClick(page, tools.getByRole("button", { name: "Lock" }));
  await expect(mark).toHaveCount(1);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const publish = page.getByRole("main").getByRole("button", { name: "Publish" });
  await publish.scrollIntoViewIfNeeded();
  await mouseClick(page, publish);
  const dialog = page.getByRole("dialog", { name: /^Publish to / });
  // Ready to send? runs first: the Welcome template's example.com links are worth a look.
  await expect(
    dialog.getByRole("region", { name: "Ready to send?" }).getByRole("group", {
      name: "Suggestions",
    }),
  ).toBeVisible();
  await mouseClick(page, dialog.getByRole("button", { name: "Publish" }));
  await expect(dialog).toBeHidden();
  // Once it's live in both workspaces, the lock with it.
  await expect(page.getByText("Live in 2 of 2")).toBeVisible({ timeout: 15_000 });

  const theirs = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signInWithLink(theirs, manager.email);
  await theirs.goto(`/w/${owner.workspaces["Harbor Lodge"]!}`);
  // Getting started loads after the list and moves it down: aim once the page has settled.
  await theirs.waitForLoadState("networkidle");
  await mouseClick(
    theirs,
    theirs.getByRole("main").getByRole("link", { name: /^Booking confirmed/ }),
  );
  await expect(canvas(theirs).getByRole("img", { name: /^Locked by / })).toHaveCount(1);
  // A Workspace's Manager has no Lock: the toolbar only moves blocks.
  await expect(canvas(theirs).getByRole("button", { name: /^Lock/ })).toHaveCount(0);
});
