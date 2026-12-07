import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, joinAs, seedPerson, signIn, signInWithLink, type SeededPerson } from "./seed.ts";
import { mouseClick, openFromEmailMenu, openFromHeader } from "./ui.ts";

/**
 * Common emails (docs/adr/0060): an Admin makes one in the Account area and publishes it to
 * every workspace; a building's Manager changes theirs; the Admin updates it; the Manager keeps
 * theirs, then takes theirs. Driven with the mouse and the keyboard, as people would.
 */

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** The window as the person sees it, scrolled where they are. */
async function shotInView(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.use({ viewport: { width: 1280, height: 860 } });

async function accountOf(owner: SeededPerson): Promise<string> {
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  return accounts[0]!.accountId;
}

/** Clicks into a one-line field and types over what's there. */
async function typeOver(page: Page, field: Locator, text: string): Promise<void> {
  await mouseClick(page, field);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await expect(field).toHaveText(text);
}

function subject(page: Page): Locator {
  return page.getByRole("textbox", { name: "Subject", exact: true });
}

/** Waits until every edit on the page is saved. */
async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

/** The Admin's Publish of the common email, confirmed, until the workspaces have it. */
async function publishCommon(page: Page, workspaces: number): Promise<void> {
  await saved(page);
  const publish = page.getByRole("main").getByRole("button", { name: "Publish" });
  await publish.scrollIntoViewIfNeeded();
  await mouseClick(page, publish);
  const dialog = page.getByRole("dialog", { name: /^Publish to / });
  // The first time it says where it goes, with no list of changes; after that, its changes in a
  // line, with the list behind "See what changed".
  const goesOut = dialog.getByRole("region", { name: "What goes out" });
  await expect(goesOut).toContainText(/for the first time|changes? goes? out/);
  await expect(dialog.getByRole("region", { name: "What changes" })).toHaveCount(0);
  await shotInView(
    page,
    `common-publish-${(await goesOut.textContent())?.includes("first time") ? "first" : "later"}`,
  );
  // Ready to send? runs first, as in a Workspace's Publish: the Welcome template's example.com
  // links are worth a look, and still publish.
  const ready = dialog.getByRole("region", { name: "Ready to send?" });
  await expect(ready.getByRole("group", { name: "Suggestions" })).toContainText(
    /The link "[^"]+" still goes to example\.com/,
  );
  await mouseClick(page, dialog.getByRole("button", { name: "Publish" }));
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText(`Published. On its way to ${String(workspaces)} workspaces.`),
  ).toBeVisible();
  await mouseClick(page, page.getByRole("button", { name: "Dismiss" }));
}

function bar(page: Page): Locator {
  return page.getByRole("region", { name: "From Op" });
}

/**
 * Opens Booking confirmed from Emails with the mouse, aiming again if the list moved under it
 * (Getting started settles above it as the page loads).
 */
async function openEmail(page: Page): Promise<void> {
  await openFromHeader(
    page,
    page.getByRole("main").getByRole("link", { name: /Booking confirmed/ }),
    bar(page),
  );
}

test("an Admin's common email, a Manager's own version of it, then Keep mine and Use theirs", async ({
  page,
  browser,
}) => {
  // Two people in two windows and three publishes: the longest test here, 24 to 27 s on CI.
  test.slow();
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const harbor = owner.workspaces["Harbor Lodge"]!;
  await asPerson(owner, harbor, "PUT", "/v1/theme/primaryColor", { value: "#0b6e4f" });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);

  // The Admin makes a booking confirmation in the Account area, from the Welcome template.
  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails`);
  await expect(page.getByRole("heading", { name: "Common emails", level: 1 })).toBeVisible();
  await shot(page, "common-emails-empty");
  await mouseClick(page, page.getByRole("button", { name: "New common email" }));
  const gallery = page.getByRole("dialog", { name: "New common email" });
  await mouseClick(page, gallery.getByText("Welcome", { exact: true }));
  await gallery.getByLabel("Name", { exact: true }).fill("Booking confirmed");
  await shot(page, "common-emails-new");
  await mouseClick(page, gallery.getByRole("button", { name: "Create email" }));
  await expect(page.getByRole("heading", { name: "Booking confirmed", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  await typeOver(page, subject(page), "Your stay is booked");
  await saved(page);
  await shot(page, "common-email-designer");
  await page.setViewportSize({ width: 420, height: 860 });
  await expect(page.getByRole("button", { name: "Publish" })).toBeVisible();
  await shot(page, "common-email-narrow");
  await page.setViewportSize({ width: 1280, height: 860 });
  await publishCommon(page, 2);
  await expect(page.getByText("Live in 2 of 2")).toBeVisible();

  // Harbor Lodge's Manager finds it there, with their own colours, and changes it.
  const theirs = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signInWithLink(theirs, manager.email);
  const emails = theirs.getByRole("main");
  await expect(emails.getByText("From Op")).toBeVisible();
  await openEmail(theirs);
  await expect(bar(theirs)).toContainText("Using Op's email");
  await shot(theirs, "common-copy-using");
  await expect(subject(theirs)).toHaveText("Your stay is booked");
  await typeOver(theirs, subject(theirs), "Harbor Lodge: you're booked");
  // The first change asks first: it makes this email Harbor Lodge's own.
  await mouseClick(theirs, theirs.getByRole("button", { name: "Make it my version" }));
  await expect(bar(theirs)).toContainText("Your version");
  await shot(theirs, "common-copy-own");

  // The Admin updates it: it reaches Maple Court at once, and Harbor Lodge keeps its own.
  await typeOver(page, subject(page), "We can't wait to see you");
  await publishCommon(page, 2);
  await expect(page.getByText(/Live in 1 of 2 · 1 has its own version/)).toBeVisible();
  await mouseClick(page, page.getByRole("button", { name: "See workspaces" }));
  const where = page.getByRole("dialog", { name: "Where it's live" });
  await expect(where.getByRole("listitem").filter({ hasText: "Harbor Lodge" })).toContainText(
    "Has its own version",
  );
  await shot(page, "common-email-where");
  await mouseClick(page, where.getByRole("button", { name: "Done" }));

  // The Manager sees the update, compares, and keeps theirs.
  await theirs.reload();
  await expect(bar(theirs)).toContainText("Updated by Op");
  await shot(theirs, "common-copy-updated");
  await theirs.setViewportSize({ width: 420, height: 860 });
  await expect(bar(theirs).getByRole("button", { name: "Keep mine" })).toBeVisible();
  await shot(theirs, "common-copy-updated-narrow");
  await theirs.setViewportSize({ width: 1280, height: 860 });
  await mouseClick(theirs, bar(theirs).getByRole("button", { name: "Compare" }));
  const compare = theirs.getByRole("dialog", { name: "Compare with Op's update" });
  await expect(compare.getByRole("region", { name: "Op's update" })).toBeVisible();
  await expect(
    compare
      .getByRole("region", { name: "Op's update" })
      .frameLocator("iframe")
      .getByText("Welcome aboard!")
      .first(),
  ).toBeVisible();
  // Each side's subject and preview text, with what's different highlighted.
  const update = compare.getByRole("region", { name: "Op's update" });
  const own = compare.getByRole("region", { name: "Your version" });
  await expect(update.locator("dd[data-changed]")).toHaveText("We can't wait to see you");
  await expect(own.locator("dd[data-changed]")).toHaveText("Harbor Lodge: you're booked");
  await expect(update.getByText("Preview text")).toBeVisible();
  await shot(theirs, "common-copy-compare");
  await mouseClick(theirs, compare.getByRole("button", { name: "Keep mine" }));
  await expect(compare).toBeHidden();
  await expect(bar(theirs)).toContainText("Your version");
  await expect(subject(theirs)).toHaveText("Harbor Lodge: you're booked");

  // Another update; this time the Manager takes theirs, and it's live at once.
  await typeOver(page, subject(page), "See you soon");
  await publishCommon(page, 2);
  await theirs.reload();
  await expect(bar(theirs)).toContainText("Updated by Op");
  await mouseClick(theirs, bar(theirs).getByRole("button", { name: "Go back to Op's email" }));
  const confirm = theirs.getByRole("dialog", { name: "Use their version?" });
  await mouseClick(theirs, confirm.getByRole("button", { name: "Use theirs" }));
  await expect(bar(theirs)).toContainText("Using Op's email");
  await expect(subject(theirs)).toHaveText("See you soon");
  await shot(theirs, "common-copy-back");
  await theirs.close();

  // Back in the Account area, both use it again.
  await page.reload();
  await expect(page.getByText("Live in 2 of 2")).toBeVisible();
});

test("a template for new emails, under Common emails, is in every workspace's New email gallery", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const accountId = await accountOf(owner);
  await signIn(page, owner);
  // The old address lands on Common emails, below them.
  await page.goto(`/a/${accountId}/templates`);
  await expect(page.getByRole("heading", { name: "Common emails", level: 1 })).toBeVisible();
  const templates = page.getByRole("region", { name: "Starting templates" });
  await expect(templates).toContainText("None yet.");
  await shot(page, "common-templates-empty");

  // Saved from a workspace's email, for all workspaces.
  const maple = owner.workspaces["Maple Court"]!;
  await asPerson(owner, maple, "PUT", "/v1/templates/house_rules", {
    ...welcome,
    name: "House rules",
    source: "editor",
    starter: "newsletter",
  });
  await page.goto(`/w/${maple}/templates/house_rules`);
  // Under a full suite's load the page can still be settling as the menu opens.
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("button", { name: "More for this email" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /Save as template/ }));
  const save = page.getByRole("dialog", { name: "Save as template" });
  await save.getByLabel("Name", { exact: true }).fill("Building welcome");
  await mouseClick(page, save.getByText("Save as template for all workspaces"));
  await mouseClick(page, save.getByRole("button", { name: "Save template" }));
  await expect(page.getByText("Every workspace finds it under New email.")).toBeVisible();

  await page.goto(`/a/${accountId}/emails`);
  await expect(page.getByRole("list", { name: "Starting templates" })).toContainText(
    "Building welcome",
  );
  await shot(page, "common-templates");

  // Harbor Lodge's gallery has it, under From Op.
  await page.goto(`/w/${owner.workspaces["Harbor Lodge"]!}`);
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const gallery = page.getByRole("dialog", { name: "New email" });
  await expect(gallery.getByRole("heading", { name: "From Op" })).toBeVisible();
  await expect(gallery.getByRole("radio", { name: "Building welcome" })).toBeAttached();
  await shot(page, "common-templates-gallery");
});

/** The designer's body, as a list of its blocks. */
function body(page: Page): Locator {
  return page
    .getByRole("region", { name: "Email designer" })
    .getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page): Locator {
  return page.getByRole("region", { name: "Properties" });
}

/** The Welcome template's footer block, on the canvas. */
const FOOTER = /^Text "You're getting this email/;

test("an Admin locks the footer of a common email, and a Manager can't edit it", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };

  // The Admin selects the footer and locks it from its toolbar.
  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  const footer = body(page).getByRole("button", { name: FOOTER });
  await footer.scrollIntoViewIfNeeded();
  await mouseClick(page, footer);
  // Its tools move up beside the formatting bar once the text's editor has loaded: Lock is aimed
  // at once the bar shows, where they stay (as in `lockBlock`).
  await expect(body(page).getByTestId("format-bar")).toBeVisible();
  const tools = body(page).getByRole("toolbar", { name: /^Tools for Text "/ });
  await expect(tools.getByRole("button", { name: "Lock" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await shotInView(page, "locked-blocks-menu");
  await mouseClick(page, tools.getByRole("button", { name: "Lock" }));
  await expect(tools.getByRole("button", { name: "Locked" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const mark = body(page).getByRole("img", { name: "Workspaces can't change this" });
  await expect(mark).toHaveCount(1);
  await expect(properties(page)).toContainText("Workspaces can't change this.");
  await shotInView(page, "locked-blocks-admin");
  await publishCommon(page, 2);

  // Harbor Lodge's Manager sees the lock, and the footer can't be changed, moved or deleted.
  const theirs = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signInWithLink(theirs, manager.email);
  await openEmail(theirs);
  await expect(bar(theirs)).toContainText(
    "One block has a lock: Op keeps it the same in every workspace",
  );
  await expect(body(theirs).getByRole("img", { name: "Locked by Op" })).toHaveCount(1);
  const theirFooter = body(theirs).getByRole("button", { name: FOOTER });
  await expect(
    body(theirs).getByRole("button", { name: /^Move Text "You're getting this email/ }),
  ).toHaveCount(0);
  await theirFooter.scrollIntoViewIfNeeded();
  await mouseClick(theirs, theirFooter);
  await expect(properties(theirs)).toContainText(
    "Locked by Op. You can't change, move or delete it.",
  );
  await expect(properties(theirs).getByRole("button", { name: /^Delete / })).toHaveCount(0);
  // Its text isn't open to typing on the canvas: a click and keys change nothing.
  await expect(body(theirs).locator('[contenteditable="true"]')).toHaveCount(0);
  await theirs.keyboard.type("Ours now");
  await expect(theirFooter).toBeVisible();
  await expect(body(theirs)).not.toContainText("Ours now");
  await expect(properties(theirs)).toContainText("Questions? Just reply");
  await shotInView(theirs, "locked-blocks-workspace");

  // The rest stays theirs to change: the title is editable on the canvas.
  const title = body(theirs).getByRole("button", { name: /^Text "Welcome aboard/ });
  await title.scrollIntoViewIfNeeded();
  await mouseClick(theirs, title);
  await expect(body(theirs).locator('[contenteditable="true"]')).toHaveCount(1);
  await expect(
    theirs.getByTestId("move-handles").getByRole("button", { name: /^Delete / }),
  ).toBeEnabled();
  await expect(bar(theirs)).toContainText("Using Op's email");

  // Phone width: still marked, still read-only.
  await theirs.setViewportSize({ width: 420, height: 860 });
  await expect(body(theirs).getByRole("img", { name: "Locked by Op" })).toBeVisible();
  await shot(theirs, "locked-blocks-workspace-narrow");
  await theirs.close();
});

/** A common "Booking confirmed" of an Account with two workspaces, and its Owner. */
async function commonEmail() {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const accountId = await accountOf(owner);
  const path = `/v1/accounts/${accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", path, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  /** The blocks the server holds Locked, by what kind each is. */
  const lockedOnServer = async (): Promise<string[]> => {
    const read = await asPerson(owner, "", "GET", `${path}/${id}`);
    const { draft } = (await read.json()) as {
      draft: { locked?: string[]; design: { elements: { id: string; type: string }[] } };
    };
    return (draft.locked ?? []).map(
      (locked) => draft.design.elements.find((element) => element.id === locked)?.type ?? locked,
    );
  };
  return { owner, accountId, id, url: `/a/${accountId}/emails/${id}`, lockedOnServer };
}

/** The design's saves take their time from here on, as on a slow connection. */
async function slowDesignSaves(page: Page): Promise<void> {
  await page.route(/\/common-templates\/[^/]+\/design$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
}

/**
 * Selects the block (one just added is selected already, its toolbar over its top edge: on a
 * block as thin as a Divider that's where a click would land) and presses Lock in its toolbar.
 * A Text opens for typing once its editor has loaded, and its tools then move up beside its
 * formatting bar: Lock is aimed at once the bar shows, where the tools stay (aimed before, the
 * press lands wherever the editor's load had got to).
 */
async function lockBlock(page: Page, block: Locator, tools: RegExp): Promise<void> {
  await block.scrollIntoViewIfNeeded();
  const text = (await block.getAttribute("aria-label"))?.startsWith('Text "') === true;
  if ((await block.getAttribute("aria-pressed")) !== "true") await mouseClick(page, block);
  if (text) await expect(body(page).getByTestId("format-bar")).toBeVisible();
  const toolbar = body(page).getByRole("toolbar", { name: tools });
  await mouseClick(page, toolbar.getByRole("button", { name: "Lock" }));
  await expect(toolbar.getByRole("button", { name: "Locked" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
}

test("a Locked block deleted and brought back with Undo is still Locked, and saved so", async ({
  page,
}) => {
  const email = await commonEmail();
  await signIn(page, email.owner);
  await page.goto(email.url);
  const footer = body(page).getByRole("button", { name: FOOTER });
  await lockBlock(page, footer, /^Tools for Text "/);
  await saved(page);
  expect(await email.lockedOnServer()).toEqual(["text"]);

  // Deleted, and the deletion saved: the server drops its Lock with it.
  await mouseClick(
    page,
    page.getByTestId("move-handles").getByRole("button", { name: /^Delete Text / }),
  );
  await expect(footer).toHaveCount(0);
  await saved(page);
  expect(await email.lockedOnServer()).toEqual([]);

  // Undo: the block is back, shown Locked, and the server holds it Locked again, however long
  // the design takes to save.
  await slowDesignSaves(page);
  const undo = page
    .getByRole("region", { name: "Email designer" })
    .getByRole("toolbar", { name: "Designer" })
    .getByRole("button", { name: "Undo" });
  await mouseClick(page, undo);
  await expect(footer).toBeVisible();
  await expect(body(page).getByRole("img", { name: "Workspaces can't change this" })).toHaveCount(
    1,
  );
  await saved(page);
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toHaveCount(0);
  expect(await email.lockedOnServer()).toEqual(["text"]);
});

test("Lock pressed on a block just added, its save still on its way, is saved after it", async ({
  page,
}) => {
  const email = await commonEmail();
  await signIn(page, email.owner);
  await page.goto(email.url);
  await expect(body(page).getByRole("button", { name: FOOTER })).toBeVisible();
  await slowDesignSaves(page);
  const palette = page
    .getByRole("region", { name: "Email designer" })
    .getByRole("region", { name: "Blocks" });
  await mouseClick(page, palette.getByRole("button", { name: "Divider", exact: true }));
  const divider = body(page).locator('button[aria-label="Divider"][aria-pressed="true"]');
  await lockBlock(page, divider, /^Tools for Divider/);
  await saved(page);
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" })).toHaveCount(0);
  expect(await email.lockedOnServer()).toEqual(["divider"]);
  await page.reload();
  await expect(body(page).getByRole("img", { name: "Workspaces can't change this" })).toHaveCount(
    1,
  );
});

test("a Lock set in one tab stays when another tab, open since before, locks another block", async ({
  page,
  context,
}) => {
  const email = await commonEmail();
  await signIn(page, email.owner);
  await page.goto(email.url);
  const other = await context.newPage();
  await other.goto(email.url);
  await expect(body(other).getByRole("button", { name: FOOTER })).toBeVisible();

  await lockBlock(page, body(page).getByRole("button", { name: FOOTER }), /^Tools for Text "/);
  await saved(page);

  // The other tab saves an edit of its own (it reads the email again), then locks the title.
  await typeOver(other, subject(other), "Your stay is booked");
  await saved(other);
  const title = body(other).getByRole("button", { name: /^Text "Welcome aboard/ });
  await lockBlock(other, title, /^Tools for Text "/);
  await saved(other);
  expect((await email.lockedOnServer()).length).toBe(2);
  // And it shows the footer Locked too, as the server holds it.
  await expect(body(other).getByRole("img", { name: "Workspaces can't change this" })).toHaveCount(
    2,
  );
});

/** A 1 × 1 PNG, for the image a person uploads. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("a picture uploaded in a common email is the Account's, whichever workspace shows it", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const accountId = await accountOf(owner);
  const base = `/v1/accounts/${accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", base, { name: "Booking", starter: "blank" });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "PUT", `${base}/${id}/design`, {
    design: {
      version: 1,
      elements: [{ id: "el_pic", type: "image", src: "https://example.com/x.png" }],
    },
  });
  await asPerson(owner, "", "PUT", `${base}/${id}/texts/el_pic.alt`, { value: "Our lobby" });
  await page.route("https://example.com/**", (route) =>
    route.fulfill({ body: PIXEL, contentType: "image/png" }),
  );

  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  const picture = body(page).getByRole("button", { name: /^Image/ });
  await picture.scrollIntoViewIfNeeded();
  await mouseClick(page, picture);

  const uploads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && /^\/v1\/(accounts\/[^/]+\/)?images$/.test(path)) {
      uploads.push(path);
    }
  });
  await properties(page)
    .getByLabel("Image file")
    .setInputFiles({ name: "lobby.png", mimeType: "image/png", buffer: PIXEL });
  await expect(properties(page)).toContainText("Uploaded: lobby.png");
  // It went to the Account, not to the workspace the preview shows the email in.
  expect(uploads).toEqual([`/v1/accounts/${accountId}/images`]);
  await mouseClick(page, properties(page).getByText("Use an image address instead"));
  const address = properties(page).getByLabel("Image address", { exact: true });
  await expect(address).toHaveValue(new RegExp(`/${accountId}/[0-9a-f]+\\.png$`));
  await expect(body(page).getByRole("img", { name: "Our lobby" })).toHaveAttribute(
    "src",
    await address.inputValue(),
  );
  await shotInView(page, "common-email-upload");
});

/** Each row's value of a field of the Details dialog ("Name", "Example"), in order. */
async function detailFields(dialog: Locator, field: string): Promise<string[]> {
  return dialog
    .getByLabel(field, { exact: true })
    .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
}

test("an Admin adds Resident name to a common email from the text bar, publishes, and the workspace's copy has it (docs/adr/0105)", async ({
  page,
}) => {
  const email = await commonEmail();
  const harbor = email.owner.workspaces["Harbor Lodge"]!;
  await signIn(page, email.owner);
  await page.goto(email.url);

  // In the title's text, Insert a field ends with Add a field…, as in a workspace's email.
  const title = body(page).getByRole("button", { name: /^Text "Welcome aboard/ });
  await title.scrollIntoViewIfNeeded();
  await mouseClick(page, title);
  const formatBar = body(page).getByTestId("format-bar");
  await expect(formatBar).toBeVisible();
  const editing = body(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeFocused();
  await mouseClick(page, formatBar.getByRole("button", { name: "Insert a field" }));
  const menu = page.getByRole("menu", { name: "Fields" });
  await expect(menu.getByRole("menuitem").first()).toHaveAccessibleName("Insert First name");
  await mouseClick(page, menu.getByRole("menuitem", { name: "Add a field…" }));
  const form = page.getByRole("form", { name: "New field" });
  await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.type("Resident name");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Ana Ruiz");
  await shotInView(page, "common-add-detail");
  await page.keyboard.press("Enter");
  await expect(form).toBeHidden();
  const chip = editing.locator("[data-liquid]").first();
  await expect(chip).toHaveText("Ana Ruiz");
  await expect(chip).toHaveAttribute("title", /Resident name/);
  await saved(page);

  // The subject's Insert a field offers it too.
  await mouseClick(
    page,
    page
      .getByRole("region", { name: "Subject and preview text" })
      .getByRole("button", { name: "Insert a field" })
      .first(),
  );
  await expect(menu.getByRole("menuitem", { name: "Insert Resident name" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The ⋯ menu's Fields lists it, with its example.
  const details = await openFromEmailMenu(page, "Fields");
  expect(await detailFields(details, "Name")).toEqual(["First name", "Resident name"]);
  expect(await detailFields(details, "Example")).toEqual(["Ada", "Ana Ruiz"]);
  await shotInView(page, "common-details");
  await mouseClick(page, details.getByRole("button", { name: "Cancel" }));
  await expect(details).toBeHidden();

  await publishCommon(page, 2);

  // Harbor Lodge's copy has it, named, with its example, and shows it in the text.
  await expect
    .poll(async () => {
      const read = await asPerson(email.owner, harbor, "GET", "/v1/templates/booking_confirmed");
      const { schema } = (await read.json()) as { schema: { properties?: object } };
      return Object.keys(schema.properties ?? {});
    })
    .toContain("residentName");
  await page.goto(`/w/${harbor}/templates/booking_confirmed`);
  await expect(body(page)).toContainText("Ana Ruiz");
  const theirs = await openFromEmailMenu(page, "Fields");
  expect(await detailFields(theirs, "Name")).toEqual(["First name", "Resident name"]);
  expect(await detailFields(theirs, "Example")).toEqual(["Ada", "Ana Ruiz"]);
  await shotInView(page, "common-details-workspace");
});
