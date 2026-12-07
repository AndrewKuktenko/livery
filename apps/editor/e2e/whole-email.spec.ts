import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, publish, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, openTemplateNamed, showDeveloperDetails } from "./ui.ts";

/**
 * A design owns the whole email (ADR 0049): a Template opens as a design with its logo and
 * footer as blocks, the Brand's colours bind to blocks, and HTML that runs code isn't saved.
 * Driven with the real mouse, as a manager does.
 */

const template = "booking.confirmed";
const booking = {
  template,
  schema: {
    type: "object",
    properties: { firstName: { type: "string" }, checkIn: { type: "string" } },
  },
  sample: { firstName: "Ada", checkIn: "12 May" },
  slots: {
    subject: "Your booking is confirmed",
    body: "<p>Hi {{ firstName }}, see you on {{ checkIn }}.</p>",
  },
};
const LOGO = "https://cdn.harbour.example/logo.png";
const FOOTER = "Harbour Hotel, 1 Quay Street";

test.use({ viewport: { width: 1280, height: 1400 } });

/** A 1×1 PNG, served for the logo's address. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test.beforeEach(async ({ page }) => {
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: PIXEL, contentType: "image/png" }),
  );
});

async function seed(): Promise<SeededPerson> {
  const person = await seedPerson({ Harbour: booking });
  for (const [field, value] of Object.entries({
    logoUrl: LOGO,
    footer: FOOTER,
    senderName: "Harbour Hotel",
    senderAddress: "hello@harbour.example",
    primaryColor: "#0f766e",
  })) {
    await asPerson(person, person.workspaces.Harbour!, "PUT", `/v1/theme/${field}`, { value });
  }
  return person;
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page) {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function topLevel(page: Page) {
  return body(page).locator(":scope > li[aria-label]");
}

function properties(page: Page) {
  return designer(page).getByRole("region", { name: "Properties" });
}

/** A real click in the middle of `target`, as a person's mouse makes it. */
async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to click");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** The email the latest Version sends, rendered with the sample. */
async function liveEmail(person: SeededPerson): Promise<{ html: string; text: string }> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
    live: true,
  });
  return (await response.json()) as { html: string; text: string };
}

test("a text body opens as a design with its logo and footer; deleting both with the mouse and publishing sends neither", async ({
  page,
}) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, template);

  // Logo, the text and the footer: every part of the email is a block.
  await expect(topLevel(page)).toHaveCount(3);
  await expect(topLevel(page).nth(0)).toHaveAttribute("aria-label", "Logo");
  await expect(topLevel(page).nth(1)).toHaveAttribute("aria-label", /^Text "Hi First name/);
  await expect(topLevel(page).nth(2)).toHaveAttribute("aria-label", `Text "${FOOTER}"`);
  await expect(body(page).locator(`img[src="${LOGO}"]`)).toBeVisible();

  for (const name of [`Text "${FOOTER}"`, "Logo"]) {
    await click(page, body(page).getByRole("button", { name, exact: true }));
    // A Text's tools move up beside its formatting bar once its editor has loaded: Delete is
    // aimed at once the bar shows, where they stay.
    if (name.startsWith("Text "))
      await expect(designer(page).getByTestId("format-bar")).toBeVisible();
    await click(
      page,
      page.getByTestId("move-handles").getByRole("button", { name: `Delete ${name}` }),
    );
    await expect(body(page).getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(topLevel(page)).toHaveCount(1);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  expect(await publish(page)).toContain("Published Version 1");
  const email = await liveEmail(person);
  expect(email.html).toContain("Hi Ada, see you on 12 May.");
  expect(email.html).not.toContain(LOGO);
  expect(email.html).not.toContain(FOOTER);
  expect(email.text).toBe("Hi Ada, see you on 12 May.");
});

test("a block's colour binds to the Brand: a Brand change shows on it", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, template);

  const text = body(page).getByRole("button", { name: /^Text "Hi First name/ });
  await click(page, text);
  // The text opens in place; its colour is in Properties.
  const colour = properties(page).getByRole("button", { name: /^Text colour/ });
  await expect(colour).toContainText("Brand text");
  await click(page, colour);
  const brand = properties(page).getByRole("group", { name: "From your Brand" });
  await click(page, brand.getByRole("button", { name: "Primary", exact: true }));
  await expect(colour).toContainText("Brand primary");
  // Another block selected, the text shows as the email draws it: in the Brand's primary colour.
  await click(page, body(page).getByRole("button", { name: "Logo", exact: true }));
  await expect(text.getByTestId("email-text")).toHaveCSS("color", "rgb(15, 118, 110)");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  // The Brand's primary colour changes: the bound text follows it.
  await goTo(page, "Brand");
  const primary = page.getByRole("button", { name: "Primary colour", exact: true });
  await click(page, primary);
  const code = page.getByRole("textbox", { name: "Primary colour" });
  await code.fill("#b45309");
  await code.blur();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await openTemplateNamed(page, template);
  await expect(
    body(page)
      .getByRole("button", { name: /^Text "Hi First name/ })
      .getByTestId("email-text"),
  ).toHaveCSS("color", "rgb(180, 83, 9)");
});

test("an HTML block takes HTML, but not HTML that runs code", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, template);

  // The HTML block is for developers.
  await showDeveloperDetails(page);
  const palette = designer(page).getByRole("region", { name: "Blocks" });
  await click(page, palette.locator("summary").filter({ hasText: "Advanced" }));
  await click(page, palette.getByRole("button", { name: "HTML", exact: true }));
  const html = properties(page).getByRole("textbox", { name: "HTML" });
  await expect(html).toBeVisible();

  await html.fill('<p onclick="steal()">Hi</p>');
  await expect(properties(page)).toContainText("Emails can't hold scripts");
  await html.fill('<table role="presentation"><tr><td><b>Check-in</b> from 3 pm</td></tr></table>');
  await expect(properties(page)).not.toContainText("Emails can't hold scripts");
  await expect(body(page).getByText("Check-in", { exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
});

test("the logo block shows the Brand's logo, or an image of its own", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, template);

  await click(page, body(page).getByRole("button", { name: "Logo", exact: true }));
  await expect(properties(page).getByLabel("Image", { exact: true })).toHaveValue("theme");
  await properties(page).getByLabel("Image", { exact: true }).selectOption("own");
  const link = properties(page).getByRole("textbox", { name: "Image address" });
  await link.fill("https://cdn.harbour.example/other.png");
  await link.blur();
  await expect(
    body(page).locator('img[src="https://cdn.harbour.example/other.png"]'),
  ).toBeVisible();
  await properties(page).getByLabel("Image", { exact: true }).selectOption("theme");
  await expect(body(page).locator(`img[src="${LOGO}"]`)).toBeVisible();
});

test("the plain text is made from the design, and can be written by hand", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, template);
  // Once the page has what it starts from, so the part isn't drawn again under the mouse.
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Made by itself, so it's listed with developer details on.
  const plain = page.locator("details").filter({ hasText: "Plain text" });
  await expect(plain).toHaveCount(0);
  await showDeveloperDetails(page);
  await click(page, plain.locator("summary"));
  await expect(plain.getByLabel("Plain text made from your design")).toContainText(
    "Hi Ada, see you on 12 May.",
  );
  await click(page, plain.getByRole("button", { name: "Write my own" }));
  await plain.getByRole("textbox", { name: "Plain text" }).fill("Hello {{ firstName }}!");
  await expect(plain.locator("summary")).toContainText("Written by you");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
});

test("Brand shows the logo, colours, font and sender only, with one preview; the time zone is under Advanced", async ({
  page,
}) => {
  const person = await seed();
  await signIn(page, person);
  await goTo(page, "Brand");

  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();
  for (const section of ["Logo", "Colours", "Font", "Sender"]) {
    await expect(page.getByRole("heading", { name: section, exact: true })).toBeVisible();
  }
  for (const gone of ["Header image", "Footer text", "Time zone", "Footer lines"]) {
    await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
  }
  // One preview, of a sample email in the Brand: no second, fixed card.
  await expect(page.getByRole("region", { name: "Your Brand on an email" })).toHaveCount(0);
  const sample = page.getByRole("region", { name: "Preview" });
  await expect(sample).toHaveCount(1);
  await expect(sample).toContainText("a sample email");
  await expect(sample).toContainText("Harbour Hotel");
  await expect(sample.frameLocator("iframe").locator(`img[src="${LOGO}"]`).first()).toBeVisible();

  await goTo(page, "Advanced");
  await expect(page.getByText("Time zone", { exact: true })).toBeVisible();
});

test("the time zone is chosen from a list with a search, not typed", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await goTo(page, "Advanced");
  const zone = page.getByRole("button", { name: /^Time zone/ });
  await zone.click();
  const search = page.getByRole("combobox", { name: "Search time zones" });
  await expect(search).toBeFocused();
  await search.fill("new york");
  const options = page.getByRole("listbox", { name: "Time zones" }).getByRole("option");
  await expect(options).toHaveCount(1);
  await expect(options).toContainText("New York · America");
  await options.click();
  await expect(zone).toContainText("New York");
  await expect
    .poll(async () => {
      const response = await asPerson(person, person.workspaces.Harbour!, "GET", "/v1/theme");
      const theme = (await response.json()) as {
        fields: { timeZone: { value: string; source: string } };
      };
      return theme.fields.timeZone;
    })
    .toEqual(expect.objectContaining({ value: "America/New_York", source: "workspace" }));

  // An offset finds the zones in it; Enter takes the first.
  await zone.click();
  await search.fill("gmt+5:30");
  await expect(options.first()).toContainText("GMT+5:30");
  await search.press("Enter");
  await expect(zone).toContainText("GMT+5:30");
});
