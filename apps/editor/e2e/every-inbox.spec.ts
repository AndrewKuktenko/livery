import { WORKSPACE_HEADER } from "@livery/contract";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { TRANSPARENT_PNG } from "../../api/test/fixtures/images.ts";
import { apiUrl, asPerson, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { openTemplateNamed, showDeveloperDetails } from "./ui.ts";

/**
 * Works in every inbox (spec #50), driven with the real mouse: the designer says where classic
 * Outlook shows a block differently, an HTML block says what inboxes drop, and a see-through logo
 * is flagged under the dark-mode phone and in the Publish review before it goes live.
 */

const template = "booking.confirmed";
const booking = {
  template,
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking is confirmed" },
};
const SHOTS = process.env.LIVERY_E2E_SHOTS;

test.use({ viewport: { width: 1280, height: 1000 } });

test.beforeEach(async ({ page }) => {
  // Images the designs name elsewhere load as a pixel.
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: Buffer.from(TRANSPARENT_PNG), contentType: "image/png" }),
  );
});

/** A person whose Workspace's email is `elements`, with Element Slots `texts`. */
async function seed(elements: unknown[], texts: Record<string, string>): Promise<SeededPerson> {
  const person = await seedPerson({ Harbour: booking });
  const id = person.workspaces.Harbour!;
  await asPerson(person, id, "PUT", "/v1/theme/senderName", { value: "Harbour Hotel" });
  await asPerson(person, id, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await asPerson(person, id, "PUT", `/v1/templates/${template}/slots/${slot}/en-US`, { value });
  }
  return person;
}

/** Uploads `bytes` as an image in the person's Workspace and returns its URL. */
async function upload(person: SeededPerson, bytes: Uint8Array): Promise<string> {
  const form = new FormData();
  form.set("file", new File([Buffer.from(bytes)], "logo.png", { type: "image/png" }));
  const response = await fetch(new URL("/v1/images", apiUrl), {
    method: "POST",
    headers: {
      cookie: person.cookie,
      origin: apiUrl,
      [WORKSPACE_HEADER]: person.workspaces.Harbour!,
    },
    body: form,
  });
  expect(response.status).toBe(201);
  return ((await response.json()) as { url: string }).url;
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page) {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page) {
  return designer(page).getByRole("region", { name: "Properties" });
}

/** A real click in the middle of `target`, as a person's mouse makes it. */
async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  if (!box) throw new Error("Nothing to click");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Opens a block's "Advanced" styles with the mouse, unless they're open. */
async function openAdvanced(page: Page): Promise<void> {
  const advanced = properties(page).locator("details").filter({ hasText: "Advanced" }).last();
  if ((await advanced.getAttribute("open")) === null) {
    await click(page, advanced.locator("summary").first());
  }
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test("the designer says where classic Outlook differs: a button's rounded corners, a GIF, a see-through colour", async ({
  page,
}) => {
  const person = await seed(
    [
      { id: "el_photo", type: "image", src: "https://cdn.harbour.example/spinner.gif" },
      { id: "el_cta", type: "button", url: "https://harbour.example", style: { borderRadius: 8 } },
      { id: "el_hi", type: "text", style: { backgroundColor: "#0f766e80" } },
    ],
    {
      "el_photo.alt": "Our harbour",
      "el_cta.label": "See your booking",
      "el_hi.text": "<p>Hi</p>",
    },
  );
  await signIn(page, person);
  await openTemplateNamed(page, template);

  await click(
    page,
    body(page)
      .getByRole("button", { name: /^Image/ })
      .first(),
  );
  await expect(properties(page)).toContainText(
    "Classic Outlook for Windows shows only a GIF's first frame.",
  );

  await click(
    page,
    body(page)
      .getByRole("button", { name: /^Button/ })
      .first(),
  );
  await expect(properties(page)).not.toContainText("GIF");
  await openAdvanced(page);
  await expect(properties(page).getByLabel("Corners")).toHaveValue("8");
  await expect(properties(page)).toContainText(
    "Classic Outlook for Windows shows these corners square.",
  );
  await shot(page, "designer-corner-note");

  await click(page, body(page).getByRole("button", { name: /^Text "Hi/ }));
  await openAdvanced(page);
  await expect(properties(page)).toContainText(
    "Classic Outlook for Windows doesn't draw see-through colours",
  );
  // Its font is picked from those every inbox has: nothing to warn of.
  await expect(properties(page)).not.toContainText("web fonts");
});

test("an HTML block says which of its parts some inboxes don't show", async ({ page }) => {
  const person = await seed([{ id: "el_hi", type: "text" }], { "el_hi.text": "<p>Hi</p>" });
  await signIn(page, person);
  await openTemplateNamed(page, template);

  // The HTML block is for developers.
  await showDeveloperDetails(page);
  const palette = designer(page).getByRole("region", { name: "Blocks" });
  await click(page, palette.locator("summary").filter({ hasText: "Advanced" }));
  await click(page, palette.getByRole("button", { name: "HTML", exact: true }));
  const html = properties(page).getByRole("textbox", { name: "HTML" });
  await click(page, html);
  await html.fill('<div style="display: flex"><svg width="8" height="8"></svg>Check-in</div>');
  await expect(properties(page)).toContainText(
    "Some inboxes don't show flex or grid layouts and <svg> images here.",
  );
  await shot(page, "html-block-note");
  await html.fill('<table role="presentation"><tr><td>Check-in from 3 pm</td></tr></table>');
  await expect(properties(page)).not.toContainText("Some inboxes don't show");
});

test("a see-through logo with nothing behind it: flagged under the dark-mode phone, and in the Publish review before it goes live", async ({
  page,
}) => {
  const person = await seed(
    [
      // Above the card, on the page: nothing solid behind it (the card's colour would be).
      { id: "el_top", type: "section", outside: true, children: [{ id: "el_logo", type: "logo" }] },
      { id: "el_hi", type: "text" },
    ],
    { "el_hi.text": "<p>Hi {{ firstName }}, see you soon.</p>" },
  );
  const logo = await upload(person, TRANSPARENT_PNG);
  await asPerson(person, person.workspaces.Harbour!, "PUT", "/v1/theme/logoUrl", { value: logo });
  // The logo is live, from Brand: an email's publish never takes the Brand along.
  await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/publish", {
    only: { templates: [], theme: true, layout: false, details: false },
  });
  await signIn(page, person);
  await openTemplateNamed(page, template);
  await expect(body(page).getByRole("button", { name: "Logo", exact: true })).toBeVisible();

  // The designer's Inbox: the warning sits under the phone that shows the email in dark mode.
  const views = designer(page).getByRole("group", { name: "Preview width" });
  await click(page, views.getByRole("button", { name: "Inbox", exact: true }));
  const preview = designer(page);
  await expect(preview.getByText("Opened, in dark mode")).toBeVisible();
  await expect(preview).toContainText(
    "The logo has see-through parts and no background colour behind it",
  );
  await expect(preview).not.toContainText('Element "el_logo"');
  // Said once, under the dark-mode phone, not again in the list of every check.
  await expect(preview.getByText(/The logo has see-through parts/)).toHaveCount(1);
  await shot(page, "dark-mode-warning");
  // Desktop again, and the canvas is back.
  await click(
    page,
    designer(page)
      .getByRole("group", { name: "Preview width" })
      .getByRole("button", { name: "Desktop", exact: true }),
  );

  // The email's Publish has it in "Ready to send?" as worth a look, and publishing still goes
  // ahead.
  await click(page, publishButton(page));
  const review = page.getByRole("dialog", { name: "Publish Booking confirmed?" });
  const warnings = review
    .getByRole("region", { name: "Ready to send?" })
    .getByRole("group", { name: "Suggestions" });
  await expect(warnings).toContainText("You can publish without these.");
  await expect(warnings).toContainText(
    "The logo has see-through parts and no background colour behind it",
  );
  await shot(page, "publish-review-warning");
  await click(page, review.getByRole("button", { name: "Publish Booking confirmed" }));
  await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
    "Booking confirmed is live",
  );
  // It goes by itself; Dismiss puts it away now.
  await click(page, page.getByRole("status").getByRole("button", { name: "Dismiss" }));

  // A background colour behind the logo: the warning goes.
  await click(page, body(page).getByRole("button", { name: "Logo", exact: true }));
  await openAdvanced(page);
  await click(page, properties(page).getByRole("button", { name: /^Background colour/ }));
  const brand = properties(page).getByRole("group", { name: "From your Brand" });
  await click(page, brand.getByRole("button", { name: "Background", exact: true }));
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const checked = page.waitForResponse((response) => response.url().endsWith("/v1/checks"));
  await click(page, publishButton(page));
  await checked;
  await expect(review.getByText(/From now on, .+ sent/)).toBeVisible();
  const ready = review.getByRole("region", { name: "Ready to send?" });
  await expect(ready).not.toContainText("Checking links");
  await expect(ready).not.toContainText("see-through");
});
