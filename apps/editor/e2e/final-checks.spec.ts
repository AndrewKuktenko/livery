import { expect, test, type Locator, type Page } from "@playwright/test";
import { TRANSPARENT_PNG } from "../../api/test/fixtures/images.ts";
import {
  asPerson,
  joinAs,
  openEmailPublish,
  publishButton,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import { mouseClick, openFromHeader, seeWhatChanged } from "./ui.ts";

/**
 * The final checks inside a Workspace's email editor and Brand (#83), driven with the real mouse:
 * a pushed email published before any edit sends the logo and footer it shows, the font is
 * picked from inbox fonts in Brand and asked inline, a "Ready to send?" line opens its link, the
 * header's count is Publish's and opens it, and an Editor's Send says what goes out.
 */

const template = "booking.confirmed";
const LOGO = "https://cdn.harbour.example/logo.png";
const SHOTS = process.env.LIVERY_E2E_SHOTS;

const booking = {
  template,
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: {
    subject: "Your booking is confirmed",
    preheader: "See you on Friday",
    body: "<p>Hi {{ firstName }}, see you on Friday.</p>",
  },
};

test.beforeEach(async ({ page }) => {
  // The logo the Brand names loads as a pixel.
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: Buffer.from(TRANSPARENT_PNG), contentType: "image/png" }),
  );
});

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

function designer(page: Page): Locator {
  return page.getByRole("region", { name: "Email designer" });
}

/** The email's page, by its address. */
async function openEmail(page: Page, person: SeededPerson, name = "Harbour"): Promise<void> {
  await page.goto(`/w/${person.workspaces[name]!}/templates/${template}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
}

/** What recipients get now: the live email, rendered by the API. */
async function liveHtml(person: SeededPerson, name = "Harbour"): Promise<string> {
  const response = await asPerson(person, person.workspaces[name]!, "POST", "/v1/preview", {
    template,
    live: true,
  });
  return ((await response.json()) as { html: string }).html;
}

test.describe("at 1280 px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("an email pushed from code, published before any edit, sends the logo and footer it shows", async ({
    page,
  }) => {
    const person = await seedPerson({ Harbour: booking });
    const id = person.workspaces.Harbour!;
    await asPerson(person, id, "PUT", "/v1/theme/logoUrl", { value: LOGO });
    await asPerson(person, id, "PUT", "/v1/theme/senderName", { value: "Harbour Hotel" });
    await signIn(page, person);
    await openEmail(page, person);

    // The designer shows it with the logo and a footer, as it was converted.
    const canvas = designer(page).getByRole("list", { name: "Email", exact: true });
    await expect(canvas.getByRole("button", { name: /^Logo/ })).toBeVisible();
    await expect(canvas).toContainText("Harbour Hotel · Questions? Just reply to this email.");

    const review = await openEmailPublish(page, "Booking confirmed");
    await mouseClick(page, review.getByRole("button", { name: "Publish Booking confirmed" }));
    await expect(review).toBeHidden();
    await shot(page, "pushed-published");

    const html = await liveHtml(person);
    expect(html).toContain(LOGO);
    expect(html).toContain("Hi Ada, see you on Friday.");
    expect(html).toContain("Harbour Hotel · Questions? Just reply to this email.");
  });

  test("Brand's font is a picker of inbox fonts, and Publish names the font", async ({ page }) => {
    const person = await seedPerson({ Harbour: booking });
    // The Brand has been published before: its review lists what changed since.
    await asPerson(person, person.workspaces.Harbour!, "PUT", "/v1/theme/senderName", {
      value: "Harbour",
    });
    await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/publish", {
      only: { templates: [], theme: true },
    });
    await signIn(page, person);
    await page.goto(`/w/${person.workspaces.Harbour!}/theme`);
    const font = page.getByRole("combobox", { name: "Font" });
    await expect(font).toBeVisible();
    // Names only: no CSS lists, no web fonts.
    const options = await font.locator("option").allTextContents();
    expect(options).toContain("Helvetica (the default)");
    expect(options).toContain("Georgia");
    for (const option of options) expect(option).not.toMatch(/,|serif/);
    await expect(page.getByRole("main")).not.toContainText(/web fonts|sans-serif/);

    await mouseClick(page, font);
    await font.selectOption({ label: "Georgia" });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("banner")).toContainText(/1 change not live yet/);
    await shot(page, "brand-font");

    const review = page.getByRole("dialog", { name: "Publish Brand?" });
    await openFromHeader(page, publishButton(page), review);
    await expect(review.getByRole("region", { name: "What goes live" })).toContainText(
      "Brand: font",
    );
    await seeWhatChanged(review);
    await expect(review).toContainText("Georgia");
    await expect(review).not.toContainText("Times New Roman");
    await shot(page, "brand-font-publish");
  });

  test("the designer asks for your font once, inline, and saves it to Brand", async ({ page }) => {
    const person = await seedPerson({ Harbour: booking });
    const id = person.workspaces.Harbour!;
    await asPerson(person, id, "PUT", `/v1/templates/${template}/body-design`, {
      design: { version: 1, elements: [{ id: "el_hi", type: "text" }] },
    });
    await asPerson(person, id, "PUT", `/v1/templates/${template}/slots/el_hi.text/en-US`, {
      value: "<p>Hi {{ firstName }}</p>",
    });
    await signIn(page, person);
    await openEmail(page, person);

    await mouseClick(
      page,
      designer(page)
        .getByRole("list", { name: "Email", exact: true })
        .getByRole("button", { name: /^Text/ })
        .first(),
    );
    const ask = page.getByRole("region", { name: "Choose your font" });
    await expect(ask).toBeVisible();
    await shot(page, "font-ask");
    await ask.getByRole("combobox", { name: "Your font" }).selectOption({ label: "Verdana" });
    await mouseClick(page, ask.getByRole("button", { name: "Use this font" }));
    await expect(ask).toBeHidden();

    const theme = await asPerson(person, id, "GET", "/v1/theme");
    const fields = (await theme.json()) as { fields: { fontFamily: { value: string } } };
    expect(fields.fields.fontFamily.value).toBe("Verdana, Geneva, sans-serif");
  });

  test("the header says a new email isn't published yet, and clicking that opens Publish", async ({
    page,
  }) => {
    const person = await seedPerson({ Harbour: booking });
    const id = person.workspaces.Harbour!;
    // The Brand was never published: its change goes along with the email (docs/adr/0074).
    await asPerson(person, id, "PUT", "/v1/theme/primaryColor", { value: "#0a7d5c" });
    await signIn(page, person);
    await openEmail(page, person);

    // Nothing of the email is live: the header says so, in place of a count of "changes".
    const count = page.getByRole("banner").getByRole("button", { name: "Not published yet" });
    await expect(count).toBeVisible();
    await mouseClick(page, count);
    const review = page.getByRole("dialog", { name: "Publish Booking confirmed?" });
    await expect(review).toBeVisible();
    // The review says what goes live in words.
    await expect(review.getByRole("region", { name: "What goes live" })).toContainText(
      "Booking confirmed goes live for the first time.",
    );
    await shot(page, "counts-agree");
  });
});

/** An email whose one text block links twice to placeholder pages. */
async function twoLinks(): Promise<SeededPerson> {
  const person = await seedPerson({ Harbour: booking });
  const id = person.workspaces.Harbour!;
  await asPerson(person, id, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements: [{ id: "el_news", type: "text" }] },
  });
  await asPerson(person, id, "PUT", `/v1/templates/${template}/slots/el_news.text/en-US`, {
    value:
      '<p>New this week. <a href="https://example.com">Read the news</a>, or <a href="https://example.com/book">book a table</a>.</p>',
  });
  return person;
}

for (const [width, height, label] of [
  [1280, 900, "1280"],
  [390, 844, "390"],
] as const) {
  test.describe(`at ${label} px`, () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    test("each placeholder link is its own Ready to send? line, named by its words, and opens that link", async ({
      page,
    }) => {
      const person = await twoLinks();
      await signIn(page, person);
      // Signed in, then the window as wide as asked (a phone's hides the navigation in its menu).
      await page.setViewportSize({ width, height });
      await openEmail(page, person);

      const review = await openEmailPublish(page, "Booking confirmed");
      const list = review.getByRole("region", { name: "Ready to send?" });
      await expect(list).not.toContainText("Checking links");
      const worth = list.getByRole("group", { name: "Suggestions" });
      await expect(worth.getByRole("listitem")).toHaveCount(2);
      await expect(worth).toContainText('The link "Read the news" still goes to example.com');
      await expect(worth).toContainText('The link "book a table" still goes to example.com');
      // The email open behind it goes without saying.
      await expect(worth).not.toContainText("Booking confirmed:");
      // A new email has no list of changes: it goes live for the first time.
      await expect(review).toContainText("Booking confirmed goes live for the first time.");
      await expect(review.getByRole("list", { name: "Added" })).toHaveCount(0);
      await shot(page, `ready-lines-${label}`);

      await mouseClick(page, worth.getByRole("link", { name: /book a table/ }));
      await expect(review).toBeHidden();
      const form = page.getByRole("group", { name: "Link" });
      await expect(form).toBeVisible();
      await expect(form.getByRole("textbox", { name: "Link to" })).toHaveValue(
        "https://example.com/book",
      );
      await expect(form).toBeInViewport();
      await shot(page, `ready-jump-${label}`);
    });
  });
}

test.describe("an Editor", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("an Editor's Send says the live email goes out and a Manager publishes their changes", async ({
    page,
  }) => {
    const owner = await seedPerson({ Harbour: booking });
    const id = owner.workspaces.Harbour!;
    await asPerson(owner, id, "POST", "/v1/publish", {});
    const editor = await joinAs(owner, "Harbour", "editor");
    await signInWithLink(page, editor.email);
    await openEmail(page, owner);
    await expect(page.getByRole("main")).toContainText(
      "A Manager publishes them to make them live.",
    );
    await expect(page.getByRole("main")).not.toContainText("Publish to make them live");

    // A change of theirs waits.
    const subject = page.getByRole("textbox", { name: "Subject" });
    await mouseClick(page, subject);
    await page.keyboard.press("End");
    await page.keyboard.type(" today");
    await expect(page.getByRole("banner")).toContainText("Saved");

    const send = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
    await openFromHeader(page, page.getByRole("button", { name: "Send", exact: true }), send);
    await expect(send).toContainText(
      "They get the live email. Your newest changes go out once a Manager publishes them.",
    );
    await expect(send).not.toContainText("Publish first");
    await shot(page, "editor-send");
  });
});
