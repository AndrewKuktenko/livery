import { expect, test, type Page } from "@playwright/test";
import {
  body,
  card,
  designer,
  openAdvanced,
  openDesigner,
  properties,
  saved,
  seedDesign,
  selectBlock,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";

/**
 * Emails fit phones (issue #90, docs/adr/0104): text over 24px is two thirds as big on a phone,
 * never under 24px. The canvas's Mobile view draws what a phone shows, and the sent email does it
 * with a phone style that a 375px window applies.
 */

const design = [
  { id: "el_big", type: "text", style: { fontSize: 48, lineHeight: 58, padding: "0 50px" } },
  { id: "el_small", type: "text" },
  { id: "el_nav", type: "text", style: { fontSize: 20, phoneFontSize: 12 } },
  {
    id: "el_social",
    type: "social",
    items: ["instagram", "x", "facebook", "pinterest", "youtube", "linkedin"].map((network) => ({
      network,
      href: `https://${network}.com/harbour`,
    })),
    style: { iconSize: 34, iconPadding: 38 },
  },
];
const texts = {
  "el_big.text": "<p>Big words</p>",
  "el_small.text": '<p>Save <span style="font-size: 48px">25%</span> today</p>',
  "el_nav.text": '<p>Men <span style="font-size: 30px">Sale</span></p>',
};

/** How many rows the six social icons are on, by their tops. */
const ICON_ROWS = (icons: Element[]) =>
  new Set(icons.map((icon) => Math.round(icon.getBoundingClientRect().top))).size;

/** A style the canvas draws, by the words it holds. */
async function onCanvas(page: Page, words: string, property: string): Promise<string> {
  return body(page)
    .getByText(words, { exact: true })
    .first()
    .evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
}

/** A style the sent email has in a window `width` wide, by the words it holds. */
async function inEmail(
  page: Page,
  person: SeededPerson,
  width: number,
  words: string,
  property: string,
): Promise<string> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const sent = await page.context().newPage();
  try {
    await sent.setViewportSize({ width, height: 900 });
    await sent.setContent(html);
    return await sent
      .getByText(words, { exact: true })
      .first()
      .evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
  } finally {
    await sent.close();
  }
}

test("big text is two thirds as big on a phone: on the canvas's Mobile view and in the sent email", async ({
  page,
}) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);

  // On a computer, as set.
  expect(await onCanvas(page, "Big words", "font-size")).toBe("48px");
  expect(await inEmail(page, person, 1024, "Big words", "font-size")).toBe("48px");
  expect(await inEmail(page, person, 1024, "25%", "font-size")).toBe("48px");

  // On a phone, two thirds: the Mobile view and a phone's window agree.
  await showView(page, "Mobile");
  expect(await onCanvas(page, "Big words", "font-size")).toBe("32px");
  expect(await onCanvas(page, "Big words", "line-height")).toBe("39px");
  expect(await onCanvas(page, "25%", "font-size")).toBe("32px");
  expect(await inEmail(page, person, 375, "Big words", "font-size")).toBe("32px");
  expect(await inEmail(page, person, 375, "Big words", "line-height")).toBe("39px");
  expect(await inEmail(page, person, 375, "25%", "font-size")).toBe("32px");

  // A Text's own phone size scales its words of a size of their own: 30px at 12/20 is 18px.
  expect(await onCanvas(page, "Sale", "font-size")).toBe("18px");
  expect(await inEmail(page, person, 375, "Sale", "font-size")).toBe("18px");

  // Six icons 110px apart keep one row on a phone, on the canvas and in the sent email.
  expect(await body(page).getByTestId("social-icon").evaluateAll(ICON_ROWS)).toBe(1);
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const sent = await page.context().newPage();
  await sent.setViewportSize({ width: 375, height: 900 });
  await sent.setContent(html);
  const icons = sent.locator('img[src*="ico-social"]');
  await expect(icons).toHaveCount(6);
  expect(await icons.evaluateAll(ICON_ROWS)).toBe(1);
  await sent.close();
});

test("a manager sets a text's size on phones under Advanced: it's kept, and the Mobile view draws it", async ({
  page,
}) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);
  await selectBlock(page, 'Text "Big words"');
  await openAdvanced(page);
  const onPhones = properties(page).getByRole("combobox", { name: "Text size on phones" });
  await expect(onPhones).toHaveValue("");
  await expect(onPhones.locator("option").first()).toHaveText("Automatic (default)");

  await onPhones.selectOption({ label: "Large" });
  await saved(page);
  await page.reload();
  await selectBlock(page, 'Text "Big words"');
  await openAdvanced(page);
  await expect(properties(page).getByRole("combobox", { name: "Text size on phones" })).toHaveValue(
    "20",
  );

  // Desktop keeps its size; the Mobile view and a phone's window have the one chosen.
  expect(await onCanvas(page, "Big words", "font-size")).toBe("48px");
  await showView(page, "Mobile");
  expect(await onCanvas(page, "Big words", "font-size")).toBe("20px");
  expect(await inEmail(page, person, 375, "Big words", "font-size")).toBe("20px");
});

/** Where the sent email's first card section starts, in a window `width` wide. */
async function cardAt(page: Page, person: SeededPerson, width: number): Promise<number> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const sent = await page.context().newPage();
  try {
    await sent.setViewportSize({ width, height: 900 });
    await sent.setContent(html);
    return (await sent.locator(".lv-card").first().boundingBox())!.x;
  } finally {
    await sent.close();
  }
}

test("a manager keeps an email as designed on phones: the Mobile view and a phone's window keep its sizes and padding, and a Text's own phone size still applies", async ({
  page,
}) => {
  const person = await seedDesign(design, texts);
  await openDesigner(page, person);
  // With no block selected, Properties has what the email is on phones.
  const onPhones = properties(page).getByRole("combobox", { name: "On phones" });
  await expect(onPhones).toHaveValue("fit");
  await expect(onPhones.locator("option")).toHaveText([
    "Fit to the screen (default)",
    "Keep the design",
  ]);
  await expect(properties(page).getByRole("button", { name: /About On phones/ })).toBeVisible();
  await onPhones.selectOption({ label: "Keep the design" });
  await saved(page);
  await expect
    .poll(async () => {
      const response = await asPerson(
        person,
        person.workspaces.Harbour!,
        "GET",
        `/v1/templates/${template}/body-design`,
      );
      return ((await response.json()) as { design: { phones?: string } }).design.phones;
    })
    .toBe("keep");

  // The Mobile view and a phone's window: as on a computer.
  await showView(page, "Mobile");
  expect(await onCanvas(page, "Big words", "font-size")).toBe("48px");
  expect(await onCanvas(page, "Big words", "line-height")).toBe("58px");
  expect(await onCanvas(page, "25%", "font-size")).toBe("48px");
  expect(await inEmail(page, person, 375, "Big words", "font-size")).toBe("48px");
  expect(await inEmail(page, person, 375, "25%", "font-size")).toBe("48px");
  // Its 50px side padding stays 50px.
  const words = (await body(page).getByText("Big words", { exact: true }).boundingBox())!;
  const edge = (await card(page).boundingBox())!;
  expect(Math.round(words.x - edge.x)).toBe(50);
  // A Text's own phone size is still its size on phones, with its words in proportion.
  expect(await onCanvas(page, "Sale", "font-size")).toBe("18px");
  expect(await inEmail(page, person, 375, "Sale", "font-size")).toBe("18px");
});

test("with space around the card, a phone shows the page beside it: in the Mobile view and in the sent email", async ({
  page,
}) => {
  // An unsubscribe line in a Box outside the card ends the card above it.
  const unsubscribe = {
    id: "el_out",
    type: "section",
    outside: true,
    children: [{ id: "el_unsub", type: "text" }],
  };
  const person = await seedDesign(
    [...design, unsubscribe],
    { ...texts, "el_unsub.text": "<p>Unsubscribe here</p>" },
    { cardMargin: "20", cardRadius: "12", cardPadding: "24" },
  );
  await openDesigner(page, person);
  await showView(page, "Mobile");
  const screen = (await designer(page)
    .getByTestId("phone-frame")
    .locator(":scope > div")
    .boundingBox())!;
  const edge = (await card(page).boundingBox())!;
  expect(Math.round(edge.x - screen.x)).toBe(20);
  expect(Math.round(screen.x + screen.width - (edge.x + edge.width))).toBe(20);
  // The Box is on the page, edge to edge; the card's bottom edge above it is the card's width.
  const box = (await body(page).locator('li.outside-card[data-element="el_out"]').boundingBox())!;
  expect(Math.round(box.x)).toBe(Math.round(screen.x));
  expect(Math.round(box.width)).toBe(Math.round(screen.width));
  const end = (await body(page).getByTestId("card-end").boundingBox())!;
  expect(Math.round(end.x)).toBe(Math.round(edge.x));
  expect(Math.round(end.width)).toBe(Math.round(edge.width));

  // The sent email: 20px of page beside the card in a phone's window; at a computer's, centred.
  expect(await cardAt(page, person, 375)).toBe(20);
  expect(await cardAt(page, person, 1024)).toBe((1024 - 600) / 2);
});
