import { expect, test, type Page } from "@playwright/test";
import { apiUrl, seedPerson, signIn } from "./seed.ts";
import { goTo } from "./ui.ts";

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const EXTERNAL_WARNING = "hosted outside Livery";

async function openTheme(page: Page): Promise<void> {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await goTo(page, "Theme");
}

test("an operator uploads a logo and the Theme field gets its permanent URL", async ({ page }) => {
  await openTheme(page);
  // The accepted types come from the API, as the contract lists them.
  await expect(page.getByText("PNG, JPEG or GIF, up to 1 MB").first()).toBeVisible();

  await page
    .getByLabel("Upload logo")
    .setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG });

  const field = page.getByLabel("Logo address", { exact: true });
  await expect(field).toHaveValue(new RegExp(`^${apiUrl}/images/[0-9a-f-]+/[0-9a-f]{64}\\.png$`));
  // Shown by its file name, not Livery's URL.
  await expect(page.getByText("Uploaded: logo.png")).toBeVisible();
  await expect(field).toBeHidden();
  const thumbnail = page.getByRole("img", { name: "Logo" });
  await expect(thumbnail).toHaveJSProperty("naturalWidth", 1);
  await expect(page.getByText(EXTERNAL_WARNING)).toBeHidden();

  // The URL was saved as the Theme's draft value.
  await expect(page.getByRole("banner").getByText("Saved")).toBeVisible();
  const uploaded = await field.inputValue();
  await page.reload();
  await expect(page.getByLabel("Logo address", { exact: true })).toHaveValue(uploaded);
});

test("pasting an external image URL warns that the operator must keep it online", async ({
  page,
}) => {
  await openTheme(page);
  const field = page.getByLabel("Logo address", { exact: true });

  await field.fill("https://cdn.example.com/logo.png");

  const warning = page.getByText(EXTERNAL_WARNING);
  await expect(warning).toBeVisible();
  await expect(field).toHaveAccessibleDescription(new RegExp(EXTERNAL_WARNING));

  await field.fill("");
  await expect(warning).toBeHidden();
});

test("a file that isn't a PNG, JPEG or GIF is refused with the reason", async ({ page }) => {
  await openTheme(page);

  await page.getByLabel("Upload logo").setInputFiles({
    name: "logo.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  });

  await expect(page.getByRole("alert")).toContainText("Upload a PNG, JPEG or GIF image.");
  await expect(page.getByLabel("Logo address", { exact: true })).toHaveValue("");
});
