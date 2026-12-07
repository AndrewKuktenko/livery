import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import {
  body,
  DESKTOP,
  openAdvanced,
  openDesigner,
  PHONE,
  properties,
  saved,
  seedDesign,
  selectBlock,
  sentEmail,
  shot,
  showView,
} from "./designer-kit.ts";
import { asPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, mouseClick } from "./ui.ts";

/**
 * Link style (docs/adr/0095): Brand › Links sets the colour of a Text's links (the Primary until
 * set) and whether they're underlined; a Text can choose its own underline under Advanced. On
 * the canvas as in the email as it's sent. A Button is unaffected.
 */

const design = [
  { id: "el_text", type: "text" },
  { id: "el_cta", type: "button", url: "https://stayline.example/book" },
];
const texts = {
  "el_text.text": '<p>See <a href="https://stayline.example/stay">your stay</a> online.</p>',
  "el_cta.label": "Book now",
};

async function themeFields(person: SeededPerson): Promise<Record<string, { value: string }>> {
  const response = await asPerson(person, person.workspaces.Harbour!, "GET", "/v1/theme");
  return ((await response.json()) as { fields: Record<string, { value: string }> }).fields;
}

/** Scrolls `target` to the middle of the screen and clicks it with the mouse. */
async function click(page: Page, target: Locator): Promise<void> {
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await mouseClick(page, target);
}

/** The link's colour and underline where `scope` draws it. */
async function linkLook(scope: Locator | FrameLocator, words: string) {
  return scope
    .getByText(words, { exact: true })
    .first()
    .evaluate((node) => {
      const link = node.closest("a, .email-link") ?? node;
      const style = getComputedStyle(link);
      return { colour: style.color, underline: style.textDecorationLine };
    });
}

for (const viewport of [DESKTOP, PHONE]) {
  const at = String(viewport.width);

  test(`at ${at} px Brand › Links sets the links' colour and underline, with sensible defaults`, async ({
    page,
  }) => {
    const person = await seedDesign(design, texts, { primaryColor: "#0a7d5c" });
    await page.setViewportSize(DESKTOP);
    await signIn(page, person);
    await goTo(page, "Brand");
    await page.setViewportSize(viewport);

    const section = page
      .locator("details")
      .filter({ has: page.getByRole("heading", { name: "Links", exact: true }) });
    const colour = section.getByRole("button", { name: "Link colour", exact: true });
    await expect(colour).toContainText("your Primary colour");
    const underline = section.getByRole("switch", { name: "Underline links" });
    await expect(underline).toHaveAttribute("aria-checked", "true");
    await shot(page, `g1-brand-links-default-${at}`);

    await click(page, colour);
    const code = section.getByRole("textbox", { name: "Link colour", exact: true });
    await expect(code).toBeFocused();
    await code.fill("#cc0000");
    await code.press("Tab");
    await click(page, underline);
    await expect(underline).toHaveAttribute("aria-checked", "false");
    await expect
      .poll(async () => {
        const fields = await themeFields(person);
        return [fields.linkColor?.value, fields.linkUnderline?.value];
      })
      .toEqual(["#cc0000", "off"]);
    await section.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await shot(page, `g1-brand-links-set-${at}`);

    // Back on: the field is cleared, and links are underlined again.
    await click(page, underline);
    await expect.poll(async () => (await themeFields(person)).linkUnderline?.value).toBe("on");
  });

  test(`at ${at} px a Text's links follow the Brand on the canvas and as sent, and a Text can choose its own underline`, async ({
    page,
  }) => {
    const person = await seedDesign(design, texts, {
      primaryColor: "#0a7d5c",
      linkColor: "#cc0000",
      linkUnderline: "off",
    });
    await openDesigner(page, person, viewport);

    expect(await linkLook(body(page), "your stay")).toEqual({
      colour: "rgb(204, 0, 0)",
      underline: "none",
    });
    await shot(page, `g1-links-canvas-${at}`);
    const sent = await sentEmail(page, "your stay");
    expect(await linkLook(sent, "your stay")).toEqual({
      colour: "rgb(204, 0, 0)",
      underline: "none",
    });
    // The Button keeps the Primary.
    await expect(sent.getByRole("link", { name: "Book now" })).toBeVisible();
    await showView(page, viewport === DESKTOP ? "Desktop" : "Mobile");

    if (viewport === PHONE) return;
    // Under Advanced: Links, the Brand's until chosen. Nothing more shows by default.
    await selectBlock(page, /^Text "/);
    const panel = properties(page);
    const links = panel.getByLabel("Links", { exact: true });
    await expect(links).toBeHidden();
    await openAdvanced(page);
    await expect(links).toHaveValue("");
    await expect(links.locator("option:checked")).toHaveText("Brand's (no underline)");
    await links.selectOption("underline");
    await saved(page);
    expect(await linkLook(body(page), "your stay")).toEqual({
      colour: "rgb(204, 0, 0)",
      underline: "underline",
    });
    await shot(page, `g1-links-text-own-${at}`);
    const again = await sentEmail(page, "your stay");
    await expect.poll(async () => (await linkLook(again, "your stay")).underline).toBe("underline");
  });
}
