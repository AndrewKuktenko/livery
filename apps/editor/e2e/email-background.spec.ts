import { expect, test, type Page } from "@playwright/test";
import {
  body,
  card,
  designer,
  openDesigner,
  PHONE,
  properties,
  seedDesign,
  selectBlock,
  shot,
  template,
} from "./designer-kit.ts";
import {
  asPerson,
  joinAs,
  openEmailPublish,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * The email's background and its card (the page's colour, the card's colour, width, corners,
 * border, padding and the space around it) are the Brand's, and are reached from the designer: a
 * click on the page around the card or on the card's own edge selects "Email background and
 * card", whose Properties are those Brand settings, and the empty Properties offer it by name.
 * Driven with the mouse, at a computer's width and a phone's.
 */

const FRAME = {
  backgroundColor: "#1e293b",
  cardColor: "#fdf6ec",
  cardRadius: "16",
  cardPadding: "32",
  cardMargin: "24",
};
const NAME = "Email background and card";
const elements = [{ id: "el_hi", type: "text" }];
const words = { "el_hi.text": "<p>Thanks for booking with us.</p>" };

async function themeValue(person: SeededPerson, field: string): Promise<string | undefined> {
  const response = await asPerson(person, person.workspaces.Harbour!, "GET", "/v1/theme");
  const { fields } = (await response.json()) as { fields: Record<string, { value: string }> };
  return fields[field]?.value;
}

/** The settings of the email's background and card, in Properties. */
function settings(page: Page) {
  return properties(page).getByRole("region", { name: NAME });
}

test("a click on the page around the card, or on the card's own edge, selects the email's background and card, and Properties shows their Brand settings", async ({
  page,
}) => {
  const person = await seedDesign(elements, words, FRAME);
  await openDesigner(page, person);

  // Nothing selected: Properties offers it by name.
  await expect(properties(page)).toContainText("Select a block to change it");
  const entry = properties(page).getByRole("button", { name: NAME });
  await expect(entry).toBeVisible();
  await shot(page, "background-1280-entry");

  // The page above the card.
  const cardBox = (await card(page).boundingBox())!;
  await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y - 12);
  await expect(settings(page)).toBeVisible();
  for (const field of [
    "Background colour",
    "Card colour",
    "Email width",
    "Card corners",
    "Card border",
    "Space inside the card, top and bottom",
    "Space around the card",
  ]) {
    await expect(settings(page).getByText(field, { exact: true }).first()).toBeVisible();
  }
  // Whose they are, and what a change reaches, said where they're changed.
  await expect(settings(page)).toContainText("Part of your Brand");
  await expect(settings(page)).toContainText("every email");
  // The canvas shows what's selected.
  await expect(designer(page).getByTestId("frame-selected")).toBeVisible();
  await shot(page, "background-1280-selected");

  // A block picked instead, then the card's own bottom padding (the text's formatting bar is
  // over the top one): selected again.
  await selectBlock(page, /^Text "Thanks for booking/);
  await expect(settings(page)).toHaveCount(0);
  await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height - 10);
  await expect(settings(page)).toBeVisible();

  // And from the empty Properties, by its name.
  await page.keyboard.press("Escape");
  await expect(settings(page)).toHaveCount(0);
  await mouseClick(page, properties(page).getByRole("button", { name: NAME }));
  await expect(settings(page)).toBeVisible();
});

test("changed there, the card's corners and the page's colour are the Brand's: the canvas shows them, and they go live with the Brand when the email publishes", async ({
  page,
}) => {
  const person = await seedDesign(elements, words, FRAME);
  await openDesigner(page, person);
  await mouseClick(page, properties(page).getByRole("button", { name: NAME }));

  // Rounder corners, with the control Brand has for them.
  await mouseClick(page, settings(page).getByRole("button", { name: "More: Card corners" }));
  await expect(card(page)).toHaveCSS("border-top-left-radius", "18px");
  await expect.poll(() => themeValue(person, "cardRadius")).toBe("18");

  // A thick border: its colour is offered once there is one.
  await expect(settings(page).getByText("Card border colour", { exact: true })).toHaveCount(0);
  await mouseClick(page, settings(page).getByRole("radio", { name: "Thick" }));
  await expect(card(page)).toHaveCSS("border-top-width", "4px");
  await expect(settings(page).getByText("Card border colour", { exact: true })).toBeVisible();
  await expect.poll(() => themeValue(person, "cardBorderWidth")).toBe("4");
  await shot(page, "background-1280-changed");

  // The email's Publish says the Brand goes with it.
  await page.mouse.wheel(0, -5000);
  const dialog = await openEmailPublish(page, "Booking confirmed");
  await expect(dialog).toContainText(/Your Brand \(.*card's look.*\) goes live with it/);
});

test("a Viewer sees the email's background and card with who can change them, and nothing to change", async ({
  page,
}) => {
  const owner = await seedDesign(elements, words, FRAME);
  const viewer = await joinAs(owner, "Harbour", "viewer");
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signInWithLink(page, viewer.email);
  await openTemplateNamed(page, template);
  await expect(card(page)).toBeVisible();
  await page.waitForLoadState("networkidle");

  await mouseClick(page, properties(page).getByRole("button", { name: NAME }));
  await expect(settings(page)).toBeVisible();
  await expect(settings(page)).toContainText("Card corners");
  await expect(settings(page)).toContainText("16 px");
  await expect(settings(page)).toContainText("#1e293b");
  await expect(settings(page)).toContainText(
    "These are part of this workspace's Brand. A Manager or an Editor can change them.",
  );
  // Only its "i": nothing to press that changes anything.
  await expect(settings(page).getByRole("button", { name: /^(?!About )/ })).toHaveCount(0);
  await expect(settings(page).getByRole("textbox")).toHaveCount(0);
  await shot(page, "background-1280-viewer");
});

test("a common email shows the email's background and card as one workspace has them, and says each workspace changes its own", async ({
  page,
}) => {
  const welcome = {
    template: "welcome",
    schema: { type: "object", properties: {} },
    sample: {},
    slots: { subject: "Welcome" },
  };
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  await expect(card(page)).toBeVisible();
  await page.waitForLoadState("networkidle");

  await mouseClick(page, properties(page).getByRole("button", { name: NAME }));
  await expect(settings(page)).toContainText(
    "A common email takes each workspace's own Brand, and these are part of it. To change them, open that workspace and go to Brand.",
  );
  await expect(settings(page)).toContainText("Email width");
  await expect(settings(page).getByRole("textbox")).toHaveCount(0);
  await shot(page, "background-1280-common");
});

test("on a phone the email's background and card are a tap away, and change there too", async ({
  page,
}) => {
  const person = await seedDesign(elements, words, FRAME);
  await openDesigner(page, person, PHONE);

  // By name, above the email.
  const entry = designer(page).getByRole("button", { name: NAME }).first();
  await expect(entry).toBeVisible();
  await expect(entry).toBeInViewport();
  await shot(page, "background-390-entry");
  await mouseClick(page, entry);
  await expect(settings(page)).toBeVisible();
  await expect(settings(page)).toBeInViewport();
  await expect(settings(page)).toContainText("Part of your Brand");
  await shot(page, "background-390-sheet");

  const more = settings(page).getByRole("button", { name: "More: Card corners" });
  await more.scrollIntoViewIfNeeded();
  await mouseClick(page, more);
  await expect.poll(() => themeValue(person, "cardRadius")).toBe("18");
  await expect(card(page)).toHaveCSS("border-top-left-radius", "18px");
  // Nothing is wider than the phone.
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

  // Closed, the email is back; a tap on the page above the card opens them again.
  await mouseClick(page, designer(page).getByRole("button", { name: "Close Properties" }));
  await expect(settings(page)).toBeHidden();
  await body(page).scrollIntoViewIfNeeded();
  const cardBox = (await card(page).boundingBox())!;
  await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y - 10);
  await expect(settings(page)).toBeVisible();
});
