import { expect, test, type Locator, type Page } from "@playwright/test";
import { TRANSPARENT_PNG } from "../../api/test/fixtures/images.ts";
import { asPerson, openEmailPublish, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * "Ready to send?" (spec #50, #71), driven with the real mouse: the email's Publish dialog lists
 * what to fix before a publish and what's worth a look, each item opens its email where the problem is
 * (its block selected, or the cursor in the subject), and a must-fix item holds the publish back
 * until it's fixed.
 */

const template = "booking.confirmed";
const SHOTS = process.env.LIVERY_E2E_SHOTS;

test.beforeEach(async ({ page }) => {
  // Images the designs name elsewhere load as a pixel.
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: Buffer.from(TRANSPARENT_PNG), contentType: "image/png" }),
  );
});

/** A person whose Workspace's email has `subject`, preview text and the design `elements`. */
async function seed(
  elements: unknown[],
  texts: Record<string, string>,
  subject = "Your booking is confirmed",
): Promise<SeededPerson> {
  const person = await seedPerson({
    Harbour: {
      template,
      schema: { type: "object", properties: { firstName: { type: "string" } } },
      sample: { firstName: "Ada" },
      slots: { subject, preheader: "See you on Friday" },
    },
  });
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

function review(page: Page): Locator {
  return page.getByRole("dialog", { name: "Publish Booking confirmed?" });
}

/** Opens the email's page, and its Publish dialog. */
async function openPublishReview(page: Page): Promise<void> {
  if (!/\/templates\//.test(page.url())) {
    // By its address: on a phone the navigation is behind the menu.
    const workspace = /\/w\/([^/]+)/.exec(page.url())![1]!;
    await page.goto(`/w/${workspace}/templates/${template}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
  }
  await openEmailPublish(page, "Booking confirmed");
}

/** The dialog's own Publish. */
function confirmButton(page: Page): Locator {
  return review(page).getByRole("button", { name: "Publish Booking confirmed" });
}

/** The review's "Ready to send?", once its checks have run. */
async function readyToSend(page: Page): Promise<Locator> {
  const list = review(page).getByRole("region", { name: "Ready to send?" });
  await expect(list).toBeVisible();
  await expect(list).not.toContainText("Checking links");
  return list;
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.describe("at 1280 px", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("a button still linking to a template's example.com is worth a look, and its item opens the button", async ({
    page,
  }) => {
    const person = await seed(
      [
        { id: "el_hi", type: "text" },
        { id: "el_book", type: "button", url: "https://example.com" },
      ],
      { "el_hi.text": "<p>Hi {{ firstName }}.</p>", "el_book.label": "See your booking" },
    );
    await signIn(page, person);

    await openPublishReview(page);
    const list = await readyToSend(page);
    const worth = list.getByRole("group", { name: "Suggestions" });
    await expect(worth).toContainText(
      'The link "See your booking" still goes to example.com, a placeholder address',
    );
    await expect(confirmButton(page)).toBeEnabled();
    await shot(page, "placeholder-link");
    await mouseClick(page, worth.getByRole("link", { name: /The link "See your booking"/ }));
    await expect(review(page)).toBeHidden();
    await expect(
      designer(page)
        .getByRole("list", { name: "Email", exact: true })
        .getByRole("button", { name: /^Button/ })
        .first(),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("an image without a description must be fixed: the publish waits, and its item opens the email with the image selected", async ({
    page,
  }) => {
    const person = await seed(
      [
        { id: "el_hi", type: "text" },
        { id: "el_photo", type: "image", src: "https://cdn.harbour.example/harbour.png" },
      ],
      { "el_hi.text": "<p>Hi {{ firstName }}, see you soon.</p>" },
    );
    await signIn(page, person);

    await openPublishReview(page);
    const list = await readyToSend(page);
    const mustFix = list.getByRole("group", { name: "Fix before publishing" });
    await expect(mustFix).toContainText("An image has no description. Write what it shows");
    await expect(
      page
        .getByRole("dialog")
        .getByRole("note")
        .filter({ hasText: /to publish$/ }),
    ).toHaveText("Fix 1 problem to publish");
    await expect(list).not.toContainText("el_photo");
    const confirm = confirmButton(page);
    await expect(confirm).toBeDisabled();
    await shot(page, "must-fix");

    await mouseClick(page, mustFix.getByRole("link", { name: /An image has no description/ }));
    await expect(review(page)).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Booking confirmed");
    const image = designer(page)
      .getByRole("list", { name: "Email", exact: true })
      .getByRole("button", { name: /^Image/ })
      .first();
    await expect(image).toHaveAttribute("aria-pressed", "true");
    // The address doesn't keep it: a reload or a later click starts from nothing selected.
    await expect(page).not.toHaveURL(/block=/);
    await shot(page, "image-selected");

    // Its description written, nothing holds the publish back.
    const properties = designer(page).getByRole("region", { name: "Properties" });
    await properties.getByLabel("Image description", { exact: true }).fill("The harbour at dawn");
    await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
    await openPublishReview(page);
    const after = await readyToSend(page);
    await expect(after.getByRole("group", { name: "Fix before publishing" })).toHaveCount(0);
    await expect(after).toContainText("Nothing to fix");
    await expect(confirm).toBeEnabled();
    await shot(page, "nothing-to-fix");
    await mouseClick(page, confirm);
    await expect(page.getByRole("status").filter({ hasText: /\S/ })).toContainText(
      "Booking confirmed is live",
    );
  });

  test("a long subject is worth a look: its item puts the cursor in the subject, and the publish goes ahead", async ({
    page,
  }) => {
    const person = await seed(
      [{ id: "el_hi", type: "text" }],
      { "el_hi.text": "<p>Hi {{ firstName }}.</p>" },
      "Your booking at the Harbour Hotel is confirmed for Friday the 14th",
    );
    await signIn(page, person);

    await openPublishReview(page);
    const list = await readyToSend(page);
    await expect(list.getByRole("group", { name: "Fix before publishing" })).toHaveCount(0);
    const worth = list.getByRole("group", { name: "Suggestions" });
    await expect(worth).toContainText("You can publish without these.");
    await expect(worth).toContainText("The subject is 66 characters");
    await expect(confirmButton(page)).toBeEnabled();
    await shot(page, "worth-a-look");

    await mouseClick(page, worth.getByRole("link", { name: /The subject is 66 characters/ }));
    await expect(review(page)).toBeHidden();
    await expect(page.getByRole("textbox", { name: "Subject" })).toBeFocused();
    await expect(page).not.toHaveURL(/field=/);

    // It publishes, and the toast says so, without the warnings the review listed already.
    await openPublishReview(page);
    await readyToSend(page);
    await mouseClick(page, confirmButton(page));
    const toast = page.getByRole("status").filter({ hasText: "Booking confirmed is live" });
    await expect(toast).toBeVisible();
    await expect(toast).not.toContainText("the subject is 66 characters");
    await expect(toast).not.toContainText("warnings");
    await expect(toast).toBeHidden({ timeout: 12_000 });
  });
});

test.describe("on a phone-width window", () => {
  test("the list fits, and its item still opens the block", async ({ page }) => {
    const person = await seed(
      [
        { id: "el_hi", type: "text" },
        { id: "el_photo", type: "image", src: "https://cdn.harbour.example/harbour.png" },
      ],
      { "el_hi.text": "<p>FREE upgrade for {{ firstName }}!</p>" },
    );
    await signIn(page, person);
    await page.setViewportSize({ width: 390, height: 844 });
    await openPublishReview(page);
    const list = await readyToSend(page);
    await expect(list.getByRole("group", { name: "Fix before publishing" })).toContainText(
      "no description",
    );
    await expect(list.getByRole("group", { name: "Suggestions" })).toContainText(
      `"FREE" in capitals`,
    );
    const box = await list.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    await shot(page, "phone-width");

    await mouseClick(page, list.getByRole("link", { name: /"FREE" in capitals/ }));
    await expect(review(page)).toBeHidden();
    // Selected, on a phone its text opens in place to be edited, with nothing over it: a text
    // has no Properties to change at this width.
    await expect(
      designer(page).getByRole("group", { name: 'Text "FREE upgrade for First name!"' }),
    ).toBeVisible();
    await expect(designer(page).getByRole("textbox", { name: "Text" })).toBeVisible();
    await expect(designer(page).getByRole("region", { name: "Properties" })).toBeHidden();
  });
});
