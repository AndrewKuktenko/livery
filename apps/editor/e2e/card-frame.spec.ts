import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  asPerson,
  joinAs,
  publishButton,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import {
  fieldMenu,
  goTo,
  mouseClick,
  openMadeWorkspace,
  openTemplateNamed,
  showSentEmail,
  switcher,
  switchTo,
} from "./ui.ts";

/**
 * The Brand sets the email's width and the card's frame (docs/adr/0088, docs/adr/0090): a Manager
 * picks them under "Size and card" on Brand, with the mouse, sees them on Brand's sample email,
 * and gets them in the email as it's sent. The Account's Brand sets them for new workspaces, and
 * a Viewer sees them and changes none.
 */

const template = "booking.confirmed";
const booking = {
  template,
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking is confirmed", body: "<p>Hi {{ firstName }}, see you soon.</p>" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(target: Page | Locator, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await target.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

async function seed(): Promise<SeededPerson> {
  return seedPerson({ Harbour: booking });
}

/** Brand's "Size and card" section. */
function sizeAndCard(page: Page): Locator {
  return page
    .locator("details")
    .filter({ has: page.getByRole("heading", { name: "Size and card", exact: true }) });
}

/** One of a field's choices ("Email width", "Wide"). */
function choice(page: Page, field: string, name: string): Locator {
  return page
    .getByRole("radiogroup", { name: field, exact: true })
    .getByRole("radio", { name, exact: true });
}

/** Scrolls `target` to the middle of the screen, clear of the page's header, and clicks it. */
async function click(page: Page, target: Locator): Promise<void> {
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await mouseClick(page, target);
}

/** Types a number of pixels over a field's own, as a person does, and leaves the field. */
async function typePixels(page: Page, name: string, pixels: string): Promise<void> {
  const field = page.getByRole("spinbutton", { name, exact: true });
  await click(page, field);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(pixels);
  await page.keyboard.press("Tab");
}

/** Something in Brand's sample email, compiled as it's sent, whose style has `css`. */
function inPreview(page: Page, css: string): Locator {
  return page
    .getByRole("region", { name: "Preview" })
    .frameLocator("iframe")
    .first()
    .locator(`[style*="${css}"]`)
    .first();
}

/** The page is no wider than the screen: nothing to scroll sideways. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const { content, screen } = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    screen: window.innerWidth,
  }));
  expect(content).toBeLessThanOrEqual(screen);
}

// Each test sets every field with the mouse and waits for the email compiled with it.
test.describe.configure({ timeout: 150_000 });

async function themeFields(person: SeededPerson, workspaceId: string) {
  const response = await asPerson(person, workspaceId, "GET", "/v1/theme");
  return ((await response.json()) as { fields: Record<string, { value: string; source: string }> })
    .fields;
}

for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 1000 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`Brand on a ${name}: Size and card sets the email's width and the card's frame, the sample email shows each, and they're kept`, async ({
    page,
  }) => {
    const person = await seed();
    const workspaceId = person.workspaces.Harbour!;
    await signIn(page, person);
    await page.setViewportSize(viewport);
    await page.goto(`/w/${workspaceId}/theme`);

    // After Colours, in a manager's words; the border's colour waits for a border.
    const section = sizeAndCard(page);
    await expect(page.locator("details h2")).toHaveText([
      "Logo",
      "Colours",
      "Links",
      "Size and card",
      "Font",
      "Sender",
    ]);
    await expect(section.locator("label[id]")).toHaveText([
      "Email width",
      "Card corners",
      "Card border",
      "Space inside the card, top and bottom",
      "Space around the card",
    ]);
    await expect(
      section.getByRole("button", { name: "About Email width" }),
    ).toHaveAccessibleDescription(
      "How wide your emails are on a computer. Phones always fit them to the screen. Standard suits most emails; Wide suits emails led by images.",
    );
    await expect(
      section.getByRole("button", { name: "About Card corners" }),
    ).toHaveAccessibleDescription(
      "How rounded the card's corners are. Classic Outlook for Windows shows them square.",
    );
    await expect(
      section.getByRole("button", { name: "About Space inside the card, top and bottom" }),
    ).toHaveAccessibleDescription(/At 0, an image can sit flush with the card's edge\.$/);
    await expect(
      section.getByRole("button", { name: "About Space around the card" }),
    ).toHaveAccessibleDescription(
      "How much page background shows around the card: above and below it, and at its sides on narrow screens such as phones.",
    );
    await expect(section).toContainText(
      "To put something outside the card, such as an unsubscribe line under it, add a Box to an email and switch on Outside the card.",
    );
    // Nothing set yet: the defaults, said to be.
    await expect(
      section.getByRole("radiogroup", { name: "Email width" }).getByRole("radio"),
    ).toHaveCount(4);
    await expect(choice(page, "Email width", "Standard")).toBeChecked();
    await expect(choice(page, "Card border", "None")).toBeChecked();
    await expect(page.getByRole("spinbutton", { name: "Card corners" })).toHaveValue("0");
    await expect(
      page.getByRole("spinbutton", { name: "Space inside the card, top and bottom" }),
    ).toHaveValue("20");
    await expect(page.getByRole("spinbutton", { name: "Space around the card" })).toHaveValue("0");
    await expect(section.getByText(/^the default/)).toHaveCount(5);
    await expect(inPreview(page, "max-width:600px")).toBeAttached();
    await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await shot(section, `size-and-card-${name}-default`);

    // Email width: by name, or a width of its own, which can't leave 480 to 800.
    await click(page, choice(page, "Email width", "Wide"));
    await expect(choice(page, "Email width", "Wide")).toBeChecked();
    await expect(inPreview(page, "max-width:700px")).toBeAttached();
    await click(page, choice(page, "Email width", "Custom"));
    const width = page.getByRole("spinbutton", { name: "Custom width", exact: true });
    await expect(width).toHaveValue("700");
    await typePixels(page, "Custom width", "5000");
    await expect(width).toHaveValue("500");
    await typePixels(page, "Custom width", "90");
    await expect(width).toHaveValue("480");
    await typePixels(page, "Custom width", "640");
    await expect(inPreview(page, "max-width:640px")).toBeAttached();

    // Card corners: a number, typed or stepped, never past 40.
    await typePixels(page, "Card corners", "99");
    await expect(page.getByRole("spinbutton", { name: "Card corners" })).toHaveValue("40");
    await expect(page.getByRole("button", { name: "More: Card corners" })).toBeDisabled();
    await typePixels(page, "Card corners", "14");
    await click(page, page.getByRole("button", { name: "More: Card corners" }));
    await expect(page.getByRole("spinbutton", { name: "Card corners" })).toHaveValue("16");
    await expect(inPreview(page, "border-radius:16px")).toBeAttached();

    // Card border: by name; its colour shows once there is one.
    await expect(page.getByRole("button", { name: "Card border colour", exact: true })).toHaveCount(
      0,
    );
    await click(page, choice(page, "Card border", "Thin"));
    const borderColour = page.getByRole("button", { name: "Card border colour", exact: true });
    await expect(borderColour).toContainText("the default");
    // The sample email has several rows, so compile draws the border side by side.
    await expect(inPreview(page, "border-left:1px solid #e5e7eb")).toBeAttached();
    await click(page, borderColour);
    const code = page.getByRole("textbox", { name: "Card border colour", exact: true });
    await expect(code).toBeFocused();
    await code.fill("#0d645d");
    await code.press("Tab");
    await expect(inPreview(page, "border-left:1px solid #0d645d")).toBeAttached();

    // Padding inside the card, and the page above and below it.
    await typePixels(page, "Space inside the card, top and bottom", "0");
    await expect(inPreview(page, "padding:0px 0")).toBeAttached();
    await typePixels(page, "Space around the card", "30");
    await click(page, page.getByRole("button", { name: "More: Space around the card" }));
    await expect(page.getByRole("spinbutton", { name: "Space around the card" })).toHaveValue("32");
    await expect(inPreview(page, "height:32px")).toBeAttached();
    await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

    await expectNoSidewaysScroll(page);
    await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await shot(section, `size-and-card-${name}-set`);
    await shot(page, `size-and-card-${name}-page`);
    await page.getByRole("region", { name: "Preview" }).scrollIntoViewIfNeeded();
    await shot(page, `size-and-card-${name}-preview`);

    // Kept: the same after a reload, each said to be set here.
    await page.reload();
    await expect(choice(page, "Email width", "Custom")).toBeChecked();
    await expect(page.getByRole("spinbutton", { name: "Custom width", exact: true })).toHaveValue(
      "640",
    );
    await expect(page.getByRole("spinbutton", { name: "Card corners" })).toHaveValue("16");
    await expect(choice(page, "Card border", "Thin")).toBeChecked();
    await expect(
      page.getByRole("button", { name: "Card border colour", exact: true }),
    ).toContainText("set here");
    await expect(
      page.getByRole("spinbutton", { name: "Space inside the card, top and bottom" }),
    ).toHaveValue("0");
    await expect(page.getByRole("spinbutton", { name: "Space around the card" })).toHaveValue("32");
    await expect(sizeAndCard(page).getByText(/^the default/)).toHaveCount(0);
    expect(await themeFields(person, workspaceId)).toMatchObject({
      emailWidth: { value: "640", source: "workspace" },
      cardRadius: { value: "16", source: "workspace" },
      cardBorderWidth: { value: "1", source: "workspace" },
      cardBorderColor: { value: "#0d645d", source: "workspace" },
      cardPadding: { value: "0", source: "workspace" },
      cardMargin: { value: "32", source: "workspace" },
    });

    // Back to the default, from the field's menu.
    const menu = await fieldMenu(page, "Email width");
    await mouseClick(page, menu.getByRole("menuitem", { name: /^Remove this value: / }));
    // The confirmation can open below the fold, and the page settles as the menu closes.
    const remove = page
      .getByRole("alertdialog", { name: "Remove Email width?" })
      .getByRole("button", { name: "Remove" });
    await expect(remove).toBeVisible();
    await expect(async () => {
      if (await remove.isVisible()) await click(page, remove);
      await expect(remove).toHaveCount(0, { timeout: 1000 });
    }).toPass();
    await expect(choice(page, "Email width", "Standard")).toBeChecked({ timeout: 15_000 });
    await expect(page.getByRole("spinbutton", { name: "Custom width", exact: true })).toHaveCount(
      0,
    );
    await expect(inPreview(page, "max-width:600px")).toBeAttached();
    await expect
      .poll(async () => (await themeFields(person, workspaceId)).emailWidth)
      .toMatchObject({ value: "600", source: "default" });
    // Without a border, its colour isn't asked for.
    await click(page, choice(page, "Card border", "None"));
    await expect(page.getByRole("button", { name: "Card border colour", exact: true })).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("textbox", { name: "Card border colour", exact: true }),
    ).toHaveCount(0);
    await expectNoSidewaysScroll(page);
  });
}

test("the width and the card's frame set on Brand are the sent email's, and go live with it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const person = await seed();
  await signIn(page, person);
  await goTo(page, "Brand");
  await click(page, choice(page, "Email width", "Wide"));
  await typePixels(page, "Card corners", "16");
  await click(page, choice(page, "Card border", "Medium"));
  await typePixels(page, "Space inside the card, top and bottom", "0");
  await typePixels(page, "Space around the card", "32");
  await expect(inPreview(page, "height:32px")).toBeAttached();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  await openTemplateNamed(page, template);
  await page.waitForLoadState("networkidle");
  const sent = await showSentEmail(page);
  await expect(sent.locator('[style*="max-width:700px"]').first()).toBeAttached();
  await expect(sent.locator('[style*="border-radius:16px"]').first()).toBeAttached();
  await expect(sent.locator('[style*="border:2px solid #e5e7eb"]').first()).toHaveAttribute(
    "style",
    /padding:0px 0/,
  );
  await expect(sent.locator('[style*="height:32px"]')).toHaveCount(2);
  await shot(page, "inbox-framed-card");

  // The Brand was never published: an email's Publish says what of it goes live too.
  await mouseClick(page, publishButton(page));
  const review = page.getByRole("dialog", { name: "Publish Booking confirmed?" });
  await expect(review).toContainText("email width");
  await expect(review).toContainText("card's look");
  await shot(page, "publish-names-the-frame");
});

test("the Account's Brand sets the width and the card's frame, on its sample email too, and a new workspace starts with them", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  const owner = await seedPerson({ Stayline: booking });
  await signIn(page, owner);
  await switchTo(page, "Op", true);
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Brand" }),
  );
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();
  const section = sizeAndCard(page);
  await expect(section.locator("label[id]")).toHaveText([
    "Email width",
    "Card corners",
    "Card border",
    "Space inside the card, top and bottom",
    "Space around the card",
  ]);
  await expect(choice(page, "Email width", "Standard")).toBeChecked();

  // The sample email: the card as wide as its share of the widest email, square and unframed.
  const sample = page.getByTestId("brand-sample-card");
  const samplePage = page.getByTestId("brand-sample-page");
  const widthOf = async () => (await sample.boundingBox())!.width;
  await expect(sample).toHaveCSS("border-radius", "0px");
  await expect(sample).toHaveCSS("border-top-width", "0px");
  await expect(sample).toHaveCSS("padding-top", "20px");
  await expect(samplePage).toHaveCSS("padding-top", "0px");
  const standard = await widthOf();
  await click(page, choice(page, "Email width", "Narrow"));
  await expect.poll(widthOf).toBeLessThan(standard - 20);
  const narrow = await widthOf();
  await click(page, choice(page, "Email width", "Wide"));
  await expect.poll(widthOf).toBeGreaterThan(standard + 20);
  expect(narrow).toBeLessThan(await widthOf());

  await typePixels(page, "Card corners", "16");
  await expect(sample).toHaveCSS("border-radius", "16px");
  await click(page, choice(page, "Card border", "Thick"));
  await expect(sample).toHaveCSS("border-top-width", "4px");
  await expect(sample).toHaveCSS("border-top-color", "rgb(229, 231, 235)");
  await click(page, page.getByRole("button", { name: "Card border colour", exact: true }));
  const code = page.getByRole("textbox", { name: "Card border colour", exact: true });
  await code.fill("#0d645d");
  await code.press("Tab");
  await expect(sample).toHaveCSS("border-top-color", "rgb(13, 100, 93)");
  await typePixels(page, "Space inside the card, top and bottom", "40");
  await expect(sample).toHaveCSS("padding-top", "40px");
  await expect(sample).toHaveCSS("padding-bottom", "40px");
  await typePixels(page, "Space around the card", "24");
  await expect(samplePage).toHaveCSS("padding-top", "24px");
  await expect(samplePage).toHaveCSS("padding-bottom", "24px");
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();
  await shot(page, "account-size-and-card");

  // Livery's default, picked again, is no value of the Account's own.
  await typePixels(page, "Space around the card", "0");
  await expect(samplePage).toHaveCSS("padding-top", "0px");
  await expect(section.getByText("Livery's default · 0 to 80", { exact: true })).toBeVisible();

  // It fits a phone: no sideways scroll, and Narrow is still narrower than Wide.
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoSidewaysScroll(page);
  const wideOnPhone = await widthOf();
  await click(page, choice(page, "Email width", "Narrow"));
  await expect.poll(widthOf).toBeLessThan(wideOnPhone - 20);
  await click(page, choice(page, "Email width", "Wide"));
  await expect.poll(widthOf).toBe(wideOnPhone);
  await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await shot(section, "account-size-and-card-phone");
  await page.getByRole("region", { name: "Your Brand on an email" }).scrollIntoViewIfNeeded();
  await shot(page, "account-size-and-card-phone-sample");
  await expectNoSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(page.getByRole("status").filter({ hasText: "Saved" }).first()).toBeVisible();

  // A new workspace has them as its own Brand.
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Workspaces" }),
  );
  await mouseClick(page, page.getByRole("button", { name: "New workspace" }));
  await page.getByLabel("Name", { exact: true }).fill("Maple Court");
  await mouseClick(page, page.getByRole("button", { name: "Create workspace" }));
  await openMadeWorkspace(page, "Maple Court");
  await expect(switcher(page)).toHaveAccessibleName("Workspace: Maple Court. Switch");
  await goTo(page, "Brand");
  await expect(choice(page, "Email width", "Wide")).toBeChecked();
  await expect(page.getByRole("spinbutton", { name: "Card corners" })).toHaveValue("16");
  await expect(choice(page, "Card border", "Thick")).toBeChecked();
  await expect(page.getByRole("button", { name: "Card border colour", exact: true })).toContainText(
    "set here",
  );
  await expect(
    page.getByRole("spinbutton", { name: "Space inside the card, top and bottom" }),
  ).toHaveValue("40");
  await expect(page.getByRole("spinbutton", { name: "Space around the card" })).toHaveValue("0");
  await expect(inPreview(page, "max-width:700px")).toBeAttached();
  await expect(inPreview(page, "border-left:4px solid #0d645d")).toBeAttached();

  const listed = await asPerson(owner, owner.workspaces.Stayline!, "GET", "/v1/workspaces");
  const { workspaces } = (await listed.json()) as {
    workspaces: { workspaceId: string; name: string }[];
  };
  const maple = workspaces.find((workspace) => workspace.name === "Maple Court")!.workspaceId;
  expect(await themeFields(owner, maple)).toMatchObject({
    emailWidth: { value: "700", source: "workspace" },
    cardRadius: { value: "16", source: "workspace" },
    cardBorderWidth: { value: "4", source: "workspace" },
    cardBorderColor: { value: "#0d645d", source: "workspace" },
    cardPadding: { value: "40", source: "workspace" },
    cardMargin: { value: "0", source: "default" },
  });
  // Stayline, made before, keeps its own.
  expect((await themeFields(owner, owner.workspaces.Stayline!)).emailWidth).toMatchObject({
    value: "600",
    source: "default",
  });
});

for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 1000 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`a Viewer on a ${name} sees the width and the card's frame and changes none of them`, async ({
    page,
  }) => {
    const owner = await seedPerson({ Acme: booking });
    const workspaceId = owner.workspaces.Acme!;
    for (const [field, value] of [
      ["emailWidth", "640"],
      ["cardRadius", "12"],
      ["cardBorderWidth", "2"],
      ["cardBorderColor", "#0d645d"],
    ] as const) {
      const set = await asPerson(owner, workspaceId, "PUT", `/v1/theme/${field}`, { value });
      expect(set.status).toBe(200);
    }
    const viewer = await joinAs(owner, "Acme", "viewer");
    await signInWithLink(page, viewer.email);
    await page.setViewportSize(viewport);
    await page.goto(`/w/${workspaceId}/theme`);
    const section = sizeAndCard(page);
    await expect(choice(page, "Email width", "Custom")).toBeChecked();
    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && /\/v1\/theme\b/.test(new URL(request.url()).pathname)) {
        writes.push(`${request.method()} ${request.url()}`);
      }
    });

    // Every choice and number is shown, and none takes a click or a key.
    for (const radio of await section.getByRole("radio").all()) await expect(radio).toBeDisabled();
    for (const button of await section.getByRole("button", { name: /^(Less|More): / }).all()) {
      await expect(button).toBeDisabled();
    }
    await expect(section.getByRole("button", { name: /^Options for / })).toHaveCount(0);
    await click(page, choice(page, "Email width", "Narrow"));
    await expect(choice(page, "Email width", "Custom")).toBeChecked();
    await click(page, choice(page, "Card border", "None"));
    await expect(choice(page, "Card border", "Medium")).toBeChecked();
    const corners = page.getByRole("spinbutton", { name: "Card corners" });
    await click(page, corners);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("30");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Tab");
    await expect(corners).toHaveValue("12");
    await expect(page.getByRole("spinbutton", { name: "Custom width", exact: true })).toHaveValue(
      "640",
    );
    await expect(
      page.getByRole("button", { name: "Card border colour", exact: true }),
    ).toBeDisabled();
    await expectNoSidewaysScroll(page);
    await section.evaluate((element) => element.scrollIntoView({ block: "start" }));
    await shot(section, `size-and-card-${name}-viewer`);
    await page.waitForLoadState("networkidle");
    expect(writes).toEqual([]);
    expect((await themeFields(owner, workspaceId)).cardRadius).toMatchObject({ value: "12" });
  });
}
