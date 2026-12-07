import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedPerson, signIn, type SeededPerson } from "./seed.ts";
import {
  backToCanvas,
  goTo,
  mouseClick,
  openTemplateNamed,
  SENT_EMAIL,
  showSentEmail,
} from "./ui.ts";

/**
 * The Brand sets the card's colour (docs/adr/0081): a Manager picks Card colour beside Background
 * colour on Brand, with the mouse, and sees the card in it on Brand's preview, on the designer's
 * canvas and in the Inbox view.
 */

const template = "booking.confirmed";
const booking = {
  template,
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking is confirmed", body: "<p>Hi {{ firstName }}, see you soon.</p>" },
};

/** A cream card on a dark slate page. */
const CARD = "#fdf6ec";
const PAGE = "#1e293b";

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, animations: "disabled" });
}

/** Scrolls `target` to the middle of the screen, for a screenshot of what's around it. */
async function centre(target: Locator): Promise<void> {
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
}

async function seed(): Promise<SeededPerson> {
  return seedPerson({ Harbour: booking });
}

/** Sets a Brand colour as a person does: a click on its words, then its code typed in. */
async function setColour(page: Page, label: string, value: string): Promise<void> {
  const words = page.getByRole("button", { name: label, exact: true });
  await words.scrollIntoViewIfNeeded();
  await mouseClick(page, words);
  const code = page.getByRole("textbox", { name: label, exact: true });
  await expect(code).toBeFocused();
  await code.fill(value);
  await code.press("Tab");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

for (const [name, viewport] of [
  ["desktop", { width: 1280, height: 1000 }],
  ["phone", { width: 390, height: 844 }],
] as const) {
  test(`Brand on a ${name}: Card colour sits beside Background colour, with the same control`, async ({
    page,
  }) => {
    const person = await seed();
    await signIn(page, person);
    await page.setViewportSize(viewport);
    await page.goto(`/w/${person.workspaces.Harbour!}/theme`);

    const colours = page
      .locator("details")
      .filter({ has: page.getByRole("heading", { name: "Colours", exact: true }) });
    const labels = colours.locator("label").filter({ hasText: /colour$/ });
    await expect(labels).toHaveText([
      "Primary colour",
      "Background colour",
      "Card colour",
      "Text colour",
    ]);
    const card = page.getByRole("button", { name: "Card colour", exact: true });
    await expect(card).toContainText("White");
    await expect(card).toContainText("the default");
    await expect(
      colours.getByRole("button", { name: "About Card colour" }),
    ).toHaveAccessibleDescription(/The card your emails sit on/);
    await expect(page.getByRole("group", { name: "Adjust Card colour" })).toBeVisible();
    await centre(labels.nth(2));
    await shot(page, `brand-${name}-default`);

    await setColour(page, "Background colour", PAGE);
    await setColour(page, "Card colour", CARD);
    await expect(page.getByRole("textbox", { name: "Card colour", exact: true })).toHaveValue(CARD);
    // Brand's preview, a sample email compiled as it's sent, draws the card in it.
    const preview = page.getByRole("region", { name: "Preview" });
    await expect(
      preview
        .frameLocator("iframe")
        .first()
        .locator(`div[style*="background-color:${CARD}"]`)
        .first(),
    ).toBeAttached();
    await centre(labels.nth(2));
    await shot(page, `brand-${name}-cream-card`);
    if (name === "phone") {
      await preview.scrollIntoViewIfNeeded();
      await shot(page, `brand-${name}-cream-card-preview`);
    }
  });
}

test("the card colour set on Brand is the canvas's card, and the Inbox view's", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await signIn(page, await seed());
  await goTo(page, "Brand");
  await setColour(page, "Background colour", PAGE);
  await setColour(page, "Card colour", CARD);

  await openTemplateNamed(page, template);
  const designer = page.getByRole("region", { name: "Email designer" });
  const card = designer.getByTestId("email-body");
  await expect(card).toHaveCSS("background-color", "rgb(253, 246, 236)");
  await expect(card.locator("..")).toHaveCSS("background-color", "rgb(30, 41, 59)");
  await page.waitForLoadState("networkidle");
  await shot(page, "canvas-cream-card");

  const sent = await showSentEmail(page);
  await expect(sent.locator(`div[style*="background-color:${CARD}"]`).first()).toBeAttached();
  await expect(page.locator(SENT_EMAIL)).toBeVisible();
  await page.locator(SENT_EMAIL).scrollIntoViewIfNeeded();
  await shot(page, "inbox-cream-card");
  await backToCanvas(page);

  // A block's colour can be the card's: "Card", from the Brand.
  const text = designer.getByRole("button", { name: /^Text "Hi First name/ });
  await mouseClick(page, text);
  const properties = designer.getByRole("region", { name: "Properties" });
  const colour = properties.getByRole("button", { name: /^Text colour/ });
  await mouseClick(page, colour);
  const brand = properties.getByRole("group", { name: "From your Brand" });
  await expect(brand.getByRole("button")).toHaveText(["Primary", "Text", "Background", "Card"]);
  await mouseClick(page, brand.getByRole("button", { name: "Card", exact: true }));
  await expect(colour).toContainText("Brand card");
  await mouseClick(
    page,
    designer
      .getByRole("list", { name: "Email", exact: true })
      .getByRole("button", { name: "Logo", exact: true }),
  );
  await expect(text.getByTestId("email-text")).toHaveCSS("color", "rgb(253, 246, 236)");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
});
