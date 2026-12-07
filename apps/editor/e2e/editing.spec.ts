import { expect, test, type Page } from "@playwright/test";
import {
  asPerson,
  openEmailPublish,
  publishButton,
  type SeededPerson,
  seedPerson,
  signIn,
} from "./seed.ts";
import {
  fieldMenu,
  goTo,
  layoutCode,
  openColour,
  openSection,
  openTemplateNamed,
  showDeveloperDetails,
} from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Stayline, with its sender name. */
async function seedStayline(): Promise<SeededPerson> {
  const person = await seedPerson({ Stayline: booking });
  const workspace = person.workspaces.Stayline!;
  await asPerson(person, workspace, "PUT", "/v1/theme/senderName", { value: "Stayline" });
  return person;
}

async function openTemplate(page: Page): Promise<void> {
  await openTemplateNamed(page, "booking.confirmed");
}

async function openTheme(page: Page): Promise<void> {
  await goTo(page, "Theme");
}

test("removing the Workspace's own value asks first, and a clear can be undone", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  await openTemplate(page);
  const subject = page.getByLabel("Subject", { exact: true });

  // It asks first: there's nothing to fall back to.
  const menu = await fieldMenu(page, "the subject text");
  await expect(
    menu.getByRole("menuitem", { name: "Remove this value: the subject text" }),
  ).toContainText("Emails then get no text");
  await menu.getByRole("menuitem", { name: "Remove this value: the subject text" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Remove the subject text?" });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(subject).toHaveText("Your booking");

  await (
    await fieldMenu(page, "the subject text")
  )
    .getByRole("menuitem", { name: "Remove this value: the subject text" })
    .click();
  await confirm.getByRole("button", { name: "Remove" }).click();
  await expect(subject).toHaveText("");
  await expect(subject).toHaveAccessibleDescription(/Not set/);
  await page
    .getByRole("status")
    .filter({ hasText: "Removed." })
    .getByRole("button", { name: "Undo" })
    .click();
  await expect(subject).toHaveText("Your booking");
  await expect(subject).not.toHaveAccessibleDescription(/Not set/);
});

test("a Theme value that can't be published isn't saved, and the field says why", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  await openTheme(page);
  await openSection(page, "Colours");
  const colour = page.getByLabel("Primary colour", { exact: true });
  // The colour reads in words; a click opens its code.
  await openColour(page, "Primary colour");
  await colour.fill("blue-ish");
  await expect(colour).toHaveAccessibleDescription(/isn't a colour/);
  await expect(page.getByRole("alert")).toContainText("Not saved: Primary colour");
  await expect(publishButton(page)).toBeDisabled();
  // Colours a browser draws but no email can be built with are refused the same way, as the API
  // refuses them; a name or an rgb() with commas is fine.
  for (const modern of ["oklch(70% 0.1 200)", "rgb(10 125 92)", "#0a7d5cff"]) {
    await colour.fill(modern);
    await expect(page.getByRole("alert")).toContainText(
      `"${modern}" isn't a colour emails can use. Use a colour code such as #2b4fb8`,
    );
  }
  await colour.fill("rgb(10, 125, 92)");
  await expect(colour).not.toHaveAccessibleDescription(/isn't a colour/);

  await openSection(page, "Sender");
  const address = page.getByLabel("Replies go to", { exact: true });
  await colour.fill("#0a7d5c");
  await address.fill("not an email");
  await expect(address).toHaveAccessibleDescription(/isn't an email address/);
  await address.fill("north@stayline.example");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  // The preview shows who the email really comes from: Livery sends it, from Livery's address
  // for Stayline under its sender name, and replies go to the sender address.
  await expect(page.getByRole("region", { name: "Preview" })).toContainText(
    /Stayline <[a-z0-9-]+@mail\.livery\.local>/,
  );
  await expect(page.getByRole("region", { name: "Preview" })).toContainText(
    "Repliesto north@stayline.example",
  );
});

test("an Owner sets who can publish a Template in its settings; the list says Publishing: people only with developer details", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  const list = page.getByRole("main").getByRole("list").last();
  await expect(list.getByRole("link", { name: /^Booking confirmed/ })).toContainText(
    "Not published yet",
  );
  await expect(list.getByRole("link", { name: /^Booking confirmed/ })).not.toContainText(
    "Publishing: people only",
  );

  await openTemplate(page);
  // Who may publish it is a developers' setting.
  await showDeveloperDetails(page);
  await page.getByText("Email settings").click();
  await page
    .getByLabel(/^Only people can publish this email, not AI assistants or scripts/)
    .check();
  // A plain setting, said in the settings' summary: no status chip by the title.
  await expect(page.getByRole("heading", { level: 1 }).locator("..")).not.toContainText(
    "people only",
  );
  await expect(page.getByText("Email settings").locator("..")).toContainText(
    "Only people can publish this email",
  );
  await showDeveloperDetails(page, false);
  await page.getByRole("link", { name: "Livery" }).click();
  await expect(list.getByRole("link", { name: /^Booking confirmed/ })).not.toContainText(
    "Publishing: people only",
  );
  await showDeveloperDetails(page);
  await expect(list.getByRole("link", { name: /^Booking confirmed/ })).toContainText(
    "Publishing: people only",
  );
});

test("a keyboard user skips to the page", async ({ page }) => {
  const person = await seedStayline();
  await signIn(page, person);
  await openTemplate(page);
  await page.reload();
  await expect(page.getByLabel("Subject", { exact: true })).toBeVisible();

  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("a Layout that drops the body Slot says so, and its lines are numbered", async ({ page }) => {
  const person = await seedStayline();
  await signIn(page, person);
  await goTo(page, "Layout");
  const mjml = await layoutCode(page);
  const lines = (await mjml.inputValue()).split("\n").length;
  await expect(page.getByRole("main")).toContainText(
    Array.from({ length: lines }, (_, i) => String(i + 1)).join(""),
  );
  await expect(page.getByRole("alert")).toHaveCount(0);

  await mjml.fill((await mjml.inputValue()).replace("{{ slot.body }}", ""));
  await expect(page.getByRole("alert")).toContainText(
    "The Layout doesn't place {{ slot.body }}, so every email goes out without its body",
  );
});

test("a colour says what it colours, and steps darker or lighter", async ({ page }) => {
  const person = await seedStayline();
  await signIn(page, person);
  await openTheme(page);
  const primary = page.getByLabel("Primary colour", { exact: true });
  await expect(
    page.getByRole("button", { name: "About Primary colour" }),
  ).toHaveAccessibleDescription(/Buttons, links, lines/);
  await openColour(page, "Primary colour");
  await primary.fill("#808080");
  const adjust = page.getByRole("group", { name: "Adjust Primary colour" });
  await adjust.getByRole("button", { name: "Darker" }).click();
  // A step is 4 points of lightness, shown as before → after for a moment.
  await expect(primary).toHaveValue("#767676");
  await expect(page.getByRole("status").filter({ hasText: "#808080 → #767676" })).toBeVisible();
  await adjust.getByRole("button", { name: "Lighter" }).click();
  await expect(primary).toHaveValue("#808080");
  // Never near black: Darker stops at a lightness of 15.
  await primary.fill("#2b2b2b");
  await adjust.getByRole("button", { name: "Darker" }).click();
  await expect(primary).toHaveValue("#262626");
  await expect(adjust.getByRole("button", { name: "Darker" })).toBeDisabled();
});

/** Any word of a language or its switcher: where an email has one language, and on the list. */
const LANGUAGE_WORDS = /\b(English|French|Language|languages?|translat\w*|locale)\b/i;

test("French written through the API is a language of the email: the list names none, an English edit says nothing of it, and each opens by its address", async ({
  page,
}) => {
  const person = await seedStayline();
  const workspace = person.workspaces.Stayline!;
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/subject/fr", {
    value: "Votre réservation",
  });
  await signIn(page, person);
  const row = page.getByRole("main").getByRole("link", { name: /^Booking confirmed/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(LANGUAGE_WORDS);

  await openTemplate(page);
  const subject = page.getByLabel("Subject", { exact: true });
  await expect(subject).toHaveText("Your booking");
  // It has text in French, so its languages are offered (docs/adr/0119), English open.
  await expect(page.getByRole("button", { name: "Language: English" })).toBeVisible();
  // An English edit says nothing about the French: no "old text" note, no "may need updating".
  await subject.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" is confirmed");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(/translat\w*|locale|old text|updating/i);
  await expect(page.getByRole("main")).not.toContainText("Votre réservation");

  // The old address for a language opens the English; the language's own opens the French.
  const address = page.url().split("?")[0]!;
  await page.goto(`${address}?locale=fr`);
  await expect(page.getByLabel("Subject", { exact: true })).toHaveText("Your booking is confirmed");
  await page.goto(`${address}?language=fr`);
  await expect(page.getByLabel("Subject", { exact: true })).toHaveText("Votre réservation");
  await expect(page.getByRole("button", { name: "Language: French" })).toBeVisible();

  // The review names the change, and no developer's word for a language.
  const review = await openEmailPublish(page, "Booking confirmed");
  await expect(review).toContainText("Booking confirmed goes live for the first time.");
  await expect(review).not.toContainText(/\blocale\b|\(fr\)|old text/i);

  // The French stays stored, as your developers wrote it.
  const slots = (await (
    await asPerson(person, workspace, "GET", "/v1/templates/booking.confirmed/slots")
  ).json()) as { locales: Record<string, Record<string, { value: string }>> };
  expect(slots.locales.fr?.subject?.value).toBe("Votre réservation");
});
