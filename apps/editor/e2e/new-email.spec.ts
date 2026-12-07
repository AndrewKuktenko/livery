import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedPerson, signIn, type SeededPerson } from "./seed.ts";
import {
  changesItem,
  goTo,
  mouseClick,
  openEmailMenu,
  openFromEmailMenu,
  SENT_EMAIL,
} from "./ui.ts";

/**
 * Emails created in the editor (spec #50): New email's gallery of templates, personal details
 * added in the editor and inserted as chips, renaming, Save as template, and a pushed email's
 * details shown read-only. Driven with the real mouse, as a manager does.
 */

test.use({ viewport: { width: 1280, height: 1000 } });

const SHOTS = process.env.LIVERY_E2E_SHOTS;

/** A person who has just signed up: one Workspace, no emails yet. */
async function newPerson(): Promise<SeededPerson> {
  return seedPerson({});
}

function gallery(page: Page): Locator {
  return page.getByRole("dialog", { name: "New email" });
}

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page): Locator {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

/**
 * Opens New email from the page and picks `template` by its card, with the mouse, once the page
 * has loaded what it reads first, so nothing moves under the click.
 */
async function startFrom(page: Page, template: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  await expect(gallery(page)).toBeVisible();
  const card = gallery(page)
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: template, exact: true }) });
  await card.scrollIntoViewIfNeeded();
  await mouseClick(page, card.getByText(template, { exact: true }));
  await expect(gallery(page).getByRole("radio", { name: template, exact: true })).toBeChecked();
}

test("a new person creates their first email from Welcome, adds a detail, inserts it as a chip, and the preview shows its example", async ({
  page,
}) => {
  const person = await newPerson();
  await signIn(page, person);

  // The empty Emails page says what to do first.
  await expect(page.getByRole("main").getByText("Create your first email")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/emails-empty.png` });
  await expect(
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Emails" }),
  ).toBeVisible();

  await startFrom(page, "Welcome");
  // Each template is a thumbnail of the email itself; the name follows the pick.
  await expect(gallery(page).locator("iframe")).toHaveCount(6);
  await expect(gallery(page).getByLabel("Name", { exact: true })).toHaveValue("Welcome");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gallery-1280.png` });
  await mouseClick(page, gallery(page).getByRole("button", { name: "Create email" }));

  await expect(page).toHaveURL(/\/templates\/welcome$/);
  await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
  await expect(body(page).getByRole("button", { name: "Logo", exact: true })).toBeVisible();
  await expect(
    body(page).getByRole("button", { name: 'Text "Welcome aboard!"', exact: true }),
  ).toBeVisible();

  // Personal details: a new email starts with a First name, with Ada as its example.
  const details = await openFromEmailMenu(page, "Fields");
  await expect(details.getByLabel("Name", { exact: true })).toHaveValue("First name");
  await expect(details.getByLabel("Example")).toHaveValue("Ada");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/personal-details.png` });
  await mouseClick(page, details.getByRole("button", { name: "Save fields" }));
  await expect(details).toBeHidden();
  await expect(await changesItem(page, "Fields")).toContainText("1 field this email uses");
  await page.keyboard.press("Escape");

  // Inserted into the heading as a chip, at the end of its text.
  await mouseClick(
    page,
    body(page).getByRole("button", { name: 'Text "Welcome aboard!"', exact: true }),
  );
  const text = designer(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(text).toBeVisible();
  await text.press("End");
  await text.press("Backspace");
  await page.keyboard.type(", ");
  await mouseClick(page, designer(page).getByRole("button", { name: "Insert a field" }));
  const picker = page.getByRole("menu", { name: "Fields" });
  await expect(picker.getByRole("group", { name: "This email's fields" })).toContainText(
    "First name",
  );
  await mouseClick(page, picker.getByRole("menuitem", { name: "Insert First name" }));
  await expect(text.locator(".liquid-chip")).toHaveText("Ada");
  await page.keyboard.type("!");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  // The sent email, in the Inbox view, fills the chip with the example.
  await mouseClick(
    page,
    designer(page)
      .getByRole("group", { name: "Preview width" })
      .getByRole("button", { name: "Inbox", exact: true }),
  );
  const preview = page.frameLocator(SENT_EMAIL);
  await expect(preview.getByText("Welcome aboard, Ada!")).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/welcome-preview.png` });

  // The email is listed by its name.
  await goTo(page, "Emails");
  await expect(page.getByRole("link", { name: /Welcome/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/emails-list.png` });
});

test("an email is renamed from its ⋯ menu, and saved as a template that New email offers next", async ({
  page,
}) => {
  const person = await newPerson();
  await signIn(page, person);
  await startFrom(page, "Receipt");
  await mouseClick(page, gallery(page).getByRole("button", { name: "Create email" }));
  await expect(page.getByRole("heading", { name: "Receipt", level: 1 })).toBeVisible();

  await openEmailMenu(page);
  await mouseClick(page, page.getByRole("menuitem", { name: /^Rename/ }));
  const rename = page.getByRole("dialog", { name: "Rename email" });
  await rename.getByLabel("Name", { exact: true }).fill("Order receipt");
  await mouseClick(page, rename.getByRole("button", { name: "Rename" }));
  await expect(page.getByRole("heading", { name: "Order receipt", level: 1 })).toBeVisible();
  // The key stays: the address is the same.
  await expect(page).toHaveURL(/\/templates\/receipt$/);

  await openEmailMenu(page);
  await mouseClick(page, page.getByRole("menuitem", { name: /^Save as template/ }));
  const save = page.getByRole("dialog", { name: "Save as template" });
  await expect(save.getByLabel("Name", { exact: true })).toHaveValue("Order receipt");
  await save.getByLabel("Name", { exact: true }).fill("Our receipt");
  await mouseClick(page, save.getByRole("button", { name: "Save template" }));
  await expect(page.getByRole("status").filter({ hasText: 'Saved "Our receipt"' })).toBeVisible();

  await goTo(page, "Emails");
  await startFrom(page, "Our receipt");
  await expect(gallery(page).getByRole("heading", { name: "Your templates" })).toBeVisible();
  await gallery(page).getByLabel("Name", { exact: true }).fill("Refund receipt");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gallery-your-templates.png` });
  await mouseClick(page, gallery(page).getByRole("button", { name: "Create email" }));
  await expect(page).toHaveURL(/\/templates\/refund_receipt$/);
  await expect(
    body(page).getByRole("button", { name: 'Text "Thanks for your order"', exact: true }),
  ).toBeVisible();

  // A saved template can be removed from the gallery; emails made from it stay.
  await goTo(page, "Emails");
  await mouseClick(page, page.getByRole("button", { name: "New email" }));
  const card = gallery(page).locator("div.group\\/card").filter({ hasText: "Our receipt" });
  await card.hover();
  await mouseClick(page, card.getByRole("button", { name: "Remove Our receipt" }));
  await expect(gallery(page).getByRole("radio", { name: "Our receipt" })).toHaveCount(0);
});

test("an email set up by developers shows its details read-only", async ({ page }) => {
  const person = await seedPerson({
    Acme: {
      template: "booking.confirmed",
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
      slots: { subject: "Hi {{ firstName }}", body: "<p>Hello</p>" },
    },
  });
  await signIn(page, person);
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("link", { name: /Booking confirmed/ }));
  await expect(body(page).getByRole("button", { name: "Logo", exact: true })).toBeVisible();
  const details = await openFromEmailMenu(page, "Fields");
  await expect(details).toContainText("Set up by your developers");
  await expect(details.getByLabel("Name", { exact: true })).toHaveValue("First name");
  await expect(details.getByLabel("Name", { exact: true })).not.toBeEditable();
  await expect(details.getByRole("button", { name: "Add a field" })).toHaveCount(0);
});

test("New email works on a phone-width window", async ({ page }) => {
  const person = await newPerson();
  await signIn(page, person);
  await page.setViewportSize({ width: 390, height: 844 });
  await startFrom(page, "Newsletter");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/gallery-390.png` });
  await mouseClick(page, gallery(page).getByRole("button", { name: "Create email" }));
  await expect(page.getByRole("heading", { name: "Newsletter", level: 1 })).toBeVisible();
  const details = await openFromEmailMenu(page, "Fields");
  await mouseClick(page, details.getByRole("button", { name: "Add a field" }));
  // Under the First name it starts with.
  await details.getByLabel("Name", { exact: true }).last().fill("Event date");
  await details.getByLabel("Type").last().selectOption("date");
  await details.getByLabel("Example").last().fill("2026-05-12");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/personal-details-390.png` });
  await mouseClick(page, details.getByRole("button", { name: "Save fields" }));
  await expect(details).toBeHidden();
});

test("a developer finds each detail's key in Details, by a link there, and the same switch is in Settings", async ({
  page,
}) => {
  const person = await newPerson();
  await signIn(page, person);
  await startFrom(page, "Welcome");
  await mouseClick(page, gallery(page).getByRole("button", { name: "Create email" }));
  await expect(page).toHaveURL(/\/templates\/welcome$/);

  // Developer details off: no keys, but a link to show them.
  const details = await openFromEmailMenu(page, "Fields");
  await expect(details.getByLabel("Key", { exact: true })).toHaveCount(0);
  const show = details.getByRole("button", { name: "Show keys for developers" });
  await mouseClick(page, show);

  // Each detail's key, as the app sends its value: a new one's as soon as it's named.
  await expect(details.getByLabel("Key", { exact: true })).toHaveText("firstName");
  await expect(show).toHaveCount(0);
  await mouseClick(page, details.getByRole("button", { name: "Add a field" }));
  await page.keyboard.type("Coupon code");
  await expect(details.getByLabel("Key", { exact: true }).nth(1)).toHaveText("couponCode");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/details-keys.png` });
  await mouseClick(page, details.getByRole("button", { name: "Cancel" }));

  // Settings has the switch too, with the way to the keys an app uses.
  await goTo(page, "Settings");
  const developers = page.getByRole("region", { name: "For developers" });
  const switched = developers.getByRole("switch", { name: "Show developer details" });
  await expect(switched).toHaveAttribute("aria-checked", "true");
  await expect(developers.getByRole("link", { name: "Keys" })).toBeVisible();
  await mouseClick(page, switched);
  await expect(switched).toHaveAttribute("aria-checked", "false");
});
