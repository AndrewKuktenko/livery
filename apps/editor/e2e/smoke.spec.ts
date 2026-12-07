import { expect, test, type Page } from "@playwright/test";
import { publish, publishButton, seedPerson, signIn } from "./seed.ts";
import {
  backToCanvas,
  bodyHtml,
  bodyText,
  goTo,
  htmlOf,
  insertVariable,
  layoutCode,
  mouseClick,
  openTemplateNamed,
  SENT_EMAIL,
  showDeveloperDetails,
  showSentEmail,
  switcher,
  switchTo,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: {
    type: "object",
    properties: {
      firstName: { type: "string" },
      booking: { type: "object", properties: { date: { type: "string" } } },
    },
    required: ["firstName"],
  },
  sample: { firstName: "Ada", booking: { date: "12 May" } },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

const welcome = {
  template: "welcome.email",
  schema: { type: "object", properties: { name: { type: "string" } } },
  sample: { name: "Grace" },
  slots: { subject: "Welcome", body: "<p>Welcome {{ name }}</p>" },
};

/** A Template's row in the Templates list, by its name. */
function row(page: Page, title: string) {
  return page.getByRole("main").getByRole("link", { name: new RegExp(`^${title}`) });
}

/** The email as it's sent, in the designer's Inbox view. */
function preview(page: Page) {
  return page.frameLocator(SENT_EMAIL);
}

async function openPreview(page: Page): Promise<void> {
  await showSentEmail(page);
}

test("an operator signs in, edits a Slot, sees the preview change, and publishes", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);

  await openTemplateNamed(page, "booking.confirmed");

  const body = await bodyHtml(page);
  await body.fill("<p>Welcome aboard, {{ firstName }}</p>");
  await expect(body).toHaveValue("<p>Welcome aboard, {{ firstName }}</p>");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openPreview(page);
  await expect(preview(page).getByText("Welcome aboard, Ada")).toBeVisible();
  await backToCanvas(page);

  expect(await publish(page)).toContain("Published Version 1");
});

test("the nested variables of the Template's schema are offered as suggestions", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  await page.getByRole("button", { name: "Insert a field" }).first().click();
  const picker = page.getByRole("menu", { name: "Fields" });
  const date = picker.getByRole("menuitem", { name: "Insert Booking date" });
  // Each one shows the value the preview gives it, from the sample data.
  await expect(date).toContainText("12 May");
  // The email's own details come first, before the Workspace's.
  await expect(
    picker.getByRole("group").first().getByRole("menuitem", { name: "Insert Booking date" }),
  ).toBeVisible();
});

test("switching Workspace shows that Workspace's Templates", async ({ page }) => {
  const person = await seedPerson({ Acme: booking, Globex: welcome });
  await signIn(page, person);
  await expect(row(page, "Booking confirmed")).toBeVisible();

  await switchTo(page, "Globex");

  await expect(row(page, "Welcome email")).toBeVisible();
  await expect(row(page, "Booking confirmed")).toBeHidden();
});

test("with several Workspaces, signing in opens the one used last, with no page in between", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking, Globex: welcome });
  const signInByForm = async () => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();
    await page.getByLabel("Email").fill(person.email);
    await page.getByLabel("Password", { exact: true }).fill(person.password);
    await mouseClick(page, page.getByRole("button", { name: "Sign in", exact: true }));
  };
  await signInByForm();
  // Straight into a Workspace (the first, the first time): no "Welcome back", no Continue.
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toHaveCount(0);
  const first = (await switcher(page).getAttribute("aria-label"))?.includes("Acme")
    ? "Acme"
    : "Globex";
  const other = first === "Acme" ? "Globex" : "Acme";
  await switchTo(page, other);

  // Next time, the one used last.
  await mouseClick(page, page.getByRole("button", { name: "Sign out" }));
  await expect(page.getByRole("heading", { name: "Sign in to Livery" })).toBeVisible();
  await signInByForm();
  await expect(switcher(page)).toHaveAccessibleName(`Workspace: ${other}. Switch`);
  await expect(page.getByRole("button", { name: /^Continue in / })).toHaveCount(0);
});

test("publish shows blocking errors; with only warnings it publishes and shows them", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  const body = await bodyHtml(page);
  await body.fill('<p>Hi</p><img src="http://example.com/logo.png">');
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await publishButton(page).click();
  const dialog = page.getByRole("dialog", { name: "Publish Booking confirmed?" });
  // "Ready to send?" says what to fix, and Publish waits until it is.
  const ready = dialog.getByRole("region", { name: "Ready to send?" });
  await expect(ready.getByRole("group", { name: "Fix before publishing" })).toContainText("https");
  await expect(ready.getByRole("group", { name: "Suggestions" })).toContainText(
    "An image has no description",
  );
  await expect(dialog.getByRole("button", { name: "Publish Booking confirmed" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await body.fill('<p>Hi</p><img src="https://example.com/logo.png">');
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await publishButton(page).click();
  await dialog.getByRole("button", { name: "Publish Booking confirmed" }).click();
  const published = page.getByRole("status").filter({ hasText: /\S/ });
  await expect(published).toContainText("Booking confirmed is live");
  // The review listed the warnings; the toast doesn't repeat them.
  await expect(published).not.toContainText("alt");
});

test("the Theme fields and the Layout MJML are editable, and the preview follows them", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);

  await goTo(page, "Theme");
  await page.getByLabel("Replies go to", { exact: true }).fill("hello@acme.example");
  await expect(page.getByRole("region", { name: "Preview" })).toContainText("hello@acme.example");

  await goTo(page, "Layout");
  const mjml = await layoutCode(page);
  const layout = await mjml.inputValue();
  await mjml.fill(
    layout.replace("{{ slot.body }}", "<p>Thanks for choosing Acme</p>{{ slot.body }}"),
  );
  await expect(
    page.frameLocator('iframe[title="Email preview"]').getByText("Thanks for choosing Acme"),
  ).toBeVisible();
});

test("Templates show by name, with no language, and each says whether it's live", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);

  const booked = row(page, "Booking confirmed");
  await expect(booked).toContainText("Booking confirmed");
  await expect(booked).not.toContainText("English");
  // The name in code is a tooltip and a Template setting, not on the row.
  await expect(booked).not.toContainText("booking.confirmed");
  await expect(page.getByText("defineTemplate")).toHaveCount(0);
  await expect(booked).toContainText("Not published yet");
  await publish(page);
  await expect(booked).toContainText("Live");

  await booked.click();
  await expect(page.getByRole("heading", { level: 1, name: "Booking confirmed" })).toBeVisible();
  // Variables read as words with their sample; the HTML view keeps the Liquid.
  await expect(
    page
      .getByRole("region", { name: "Email designer" })
      .getByTestId("email-text")
      .first()
      .locator(".liquid-chip"),
  ).toHaveText("Ada");
  // Its name in code is a developer detail, in Email settings, which show only to developers.
  await expect(page.getByText("Email settings")).toHaveCount(0);
  await expect(page.getByText("booking.confirmed", { exact: true })).toHaveCount(0);
  await showDeveloperDetails(page);
  await page.getByText("Email settings").click();
  await expect(page.getByText("booking.confirmed", { exact: true })).toBeVisible();
});

test("the subject shows its variables as the body's chips, with its code a click away", async ({
  page,
}) => {
  const person = await seedPerson({
    Acme: { ...booking, slots: { ...booking.slots, subject: "Your booking, {{ firstName }}" } },
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const subject = page.getByRole("textbox", { name: "Subject", exact: true });
  await expect(subject.locator(".liquid-chip")).toHaveText("Ada");
  await expect(subject).not.toContainText("{{");
  // A variable from the picker goes in as a chip too.
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" on");
  await insertVariable(page, "Booking date", 0);
  await expect(subject.locator(".liquid-chip")).toHaveCount(2);
  // The code is a developer detail.
  await expect(page.getByRole("button", { name: "Show code" })).toHaveCount(0);
  await showDeveloperDetails(page);
  await page.getByRole("button", { name: "Show code" }).first().click();
  await expect(page.getByRole("textbox", { name: "Subject", exact: true })).toHaveValue(
    "Your booking, {{ firstName }} on{{ booking.date }}",
  );
});

test("a click past a line that ends in a variable puts the cursor after it, so typing keeps it", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  const body = await bodyText(page);
  const chip = body.locator(".liquid-chip");
  await expect(chip).toHaveText("Ada");
  await body.scrollIntoViewIfNeeded();
  // Past the end of the line, to the right of the chip.
  const box = (await body.boundingBox())!;
  const chipBox = (await chip.boundingBox())!;
  await page.mouse.click(box.x + box.width - 12, chipBox.y + chipBox.height / 2);
  await page.keyboard.type(", welcome!");
  await expect(chip).toHaveText("Ada");
  // On the chip itself (its right half): the cursor goes after it too.
  await chip.click({ position: { x: chipBox.width - 2, y: chipBox.height / 2 } });
  await page.keyboard.type("!");
  // A chip selected with the keyboard: typing goes after it instead of replacing it.
  await chip.click({ position: { x: 2, y: chipBox.height / 2 } });
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.type(" dear");
  await expect(chip).toHaveCount(1);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const html = await htmlOf(page, "Text");
  await expect(html).toHaveValue("<p>Hi {{ firstName }} dear!, welcome!</p>");
});

test("a click on a field in the text opens its menu: another field goes in its place, or it's removed", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  const body = await bodyText(page);
  const chip = body.locator(".liquid-chip");
  await expect(chip).toHaveText("Ada");
  // On its right half: the cursor goes after it, as a click on a chip always put it.
  const chipBox = (await chip.boundingBox())!;
  await chip.click({ position: { x: chipBox.width - 2, y: chipBox.height / 2 } });
  const menu = page.getByRole("menu", { name: "Field: First name" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "First name" })).toBeChecked();

  // Typing goes on beside the chip, and the menu goes.
  await page.keyboard.type("!");
  await expect(menu).toBeHidden();
  await expect(chip).toHaveText("Ada");

  await chip.click();
  await menu.getByRole("menuitemradio", { name: "Change to Booking date" }).click();
  await expect(menu).toBeHidden();
  await expect(chip).toHaveText("12 May");
  await page.keyboard.type(" and");

  await chip.click();
  await page
    .getByRole("menu", { name: "Field: Booking date" })
    .getByRole("menuitem", { name: "Remove field" })
    .click();
  await expect(chip).toHaveCount(0);
  // One space left between the words, the cursor after the first: what's typed goes there.
  await page.keyboard.type(" you");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(await htmlOf(page, "Text")).toHaveValue("<p>Hi you and!</p>");
});

test("the preview is as tall as the email, and an email's own script never runs", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const frame = page.locator(SENT_EMAIL);
  await openPreview(page);
  await expect(preview(page).getByText("Hi Ada")).toBeVisible();
  // A short email gets a short frame (it was a fixed 640px), with no empty block under it.
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeLessThan(400);
  const fits = await preview(page)
    .locator("html")
    .evaluate((html) => html.scrollHeight <= window.innerHeight + 1);
  expect(fits).toBe(true);

  // Liquid's own syntax would read the braces; this is plain HTML with a script in it.
  await backToCanvas(page);
  const body = await bodyHtml(page);
  await body.fill(
    '<p id="said">Hi</p><script>document.getElementById("said").textContent = "ran"</script>',
  );
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openPreview(page);
  await expect(preview(page).locator("#said")).toHaveText("Hi");
  await page.waitForTimeout(300);
  await expect(preview(page).locator("#said")).toHaveText("Hi");

  // Nor does it leave the email, by a link or a refresh, for a page whose scripts would run.
  await backToCanvas(page);
  await body.fill(
    '<p id="said">Hi</p><a id="away" href="https://example.com/away">Away</a><meta http-equiv="Refresh" content="0; url=https://example.com/away">',
  );
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openPreview(page);
  await expect(preview(page).locator("#away")).toBeVisible();
  await preview(page).locator("#away").click();
  await page.waitForTimeout(500);
  await expect(preview(page).locator("#said")).toHaveText("Hi");
});
