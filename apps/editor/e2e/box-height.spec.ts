import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import {
  body,
  card,
  DESKTOP,
  openDesigner,
  PHONE,
  properties,
  saved,
  seedDesign,
  selectBlock,
  sentEmail,
  shot,
  showView,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * A Box's height and where its blocks sit in it (docs/adr/0102): a banner is a Box with a
 * picture, a height and its words in the middle, with no Spacers. Height and Content position
 * sit beside the picture; the canvas draws the Box as tall as the sent email does, its words in
 * the same place, and words that need more room make it taller on both. With the mouse, at a
 * computer's width and a phone's.
 */

/** A 1×1 PNG, for the banner's picture. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const PICTURE = "https://cdn.harbour.example/banner.png";

const LONG = `<p>${"Long days by the water, quiet nights in the old town, and a room that looks out over the harbour. ".repeat(4)}</p>`;

function design(style: object = {}) {
  return [
    {
      id: "el_banner",
      type: "section",
      style: { backgroundImage: PICTURE, backgroundColor: "#1f2937", padding: "24px", ...style },
      children: [{ id: "el_words", type: "text", style: { color: "#ffffff", align: "center" } }],
    },
    { id: "el_after", type: "text" },
  ];
}
const words = {
  "el_words.text": "<p>Summer at the Harbour</p>",
  "el_after.text": "<p>See you soon</p>",
};

interface Placed {
  /** The Box's height. */
  height: number;
  /** How far the middle of its words is from the middle of the Box. */
  offCentre: number;
}

/**
 * Where `shown` words sit in the Box around them: on the canvas the Box's own box; in the sent email
 * the cell that draws it, the one with the Box's 24 px of padding.
 */
async function placed(shown: Locator, where: "canvas" | "email"): Promise<Placed> {
  return shown.evaluate((element, on) => {
    let outer: Element | null;
    if (on === "canvas") outer = element.closest('[data-testid="section-box"]');
    else {
      outer = element.closest("td");
      while (outer && !/padding:\s*24px/.test(outer.getAttribute("style") ?? "")) {
        outer = outer.parentElement?.closest("td") ?? null;
      }
    }
    const inner = element.getBoundingClientRect();
    const frame = outer!.getBoundingClientRect();
    return {
      height: Math.round(frame.height * 10) / 10,
      offCentre: Math.round(
        Math.abs(inner.top + inner.height / 2 - (frame.top + frame.height / 2)),
      ),
    };
  }, where);
}

async function onCanvas(page: Page, text: string): Promise<Placed> {
  return placed(body(page).getByText(text, { exact: true }).first(), "canvas");
}

async function inEmail(scope: Page | FrameLocator, text: string): Promise<Placed> {
  return placed(scope.getByText(text, { exact: true }).first(), "email");
}

/** The sent email (the drafts compiled), laid out as wide as the canvas's card. */
async function sentAsCanvas<T>(
  page: Page,
  person: SeededPerson,
  measure: (sent: Page) => Promise<T>,
): Promise<T> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
  });
  const { html } = (await response.json()) as { html: string };
  const width = Math.round(await card(page).evaluate((node) => node.getBoundingClientRect().width));
  const sent = await page.context().newPage();
  try {
    await sent.route("https://cdn.harbour.example/**", (route) =>
      route.fulfill({ body: PNG, contentType: "image/png" }),
    );
    await sent.setViewportSize({ width, height: 900 });
    await sent.setContent(html);
    return await measure(sent);
  } finally {
    await sent.close();
  }
}

async function routePicture(page: Page): Promise<void> {
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: PNG, contentType: "image/png" }),
  );
}

test("at 1280 px, Height 300 and Middle make a banner: as tall on the canvas as sent, its words in the middle, and long words grow it", async ({
  page,
}) => {
  await routePicture(page);
  const person = await seedDesign(design(), words);
  await openDesigner(page, person, DESKTOP);
  await selectBlock(page, /^Box/);
  const panel = properties(page);

  // The Box's ⓘ says how a banner is made.
  await expect(
    panel.getByRole("button", { name: "About Box", exact: true }),
  ).toHaveAccessibleDescription(
    /For a banner, give the box a background image and a height, and put the words in the middle\./,
  );
  // Height is beside the picture, not under Advanced; Content position waits for a height.
  const height = panel.getByRole("combobox", { name: "Height", exact: true });
  await expect(height).toBeVisible();
  await expect(height).toHaveValue("");
  const pictureField = await panel
    .getByRole("combobox", { name: "Background image", exact: true })
    .boundingBox();
  const padding = await panel
    .getByRole("combobox", { name: "Space inside", exact: true })
    .boundingBox();
  const heightBox = (await height.boundingBox())!;
  expect(heightBox.y).toBeGreaterThan(pictureField!.y);
  expect(heightBox.y).toBeLessThan(padding!.y);
  await expect(panel.getByRole("combobox", { name: "Content position" })).toHaveCount(0);
  const fitted = await onCanvas(page, "Summer at the Harbour");
  expect(fitted.height).toBeLessThan(120);

  // Custom… 300: the words go in the middle at once.
  await height.selectOption({ label: "Custom…" });
  const pixels = panel.getByLabel("Custom height", { exact: true });
  await mouseClick(page, pixels);
  await page.keyboard.type("300");
  await page.keyboard.press("Tab");
  const position = panel.getByRole("combobox", { name: "Content position", exact: true });
  await expect(position).toHaveValue("middle");
  await expect.poll(async () => (await onCanvas(page, "Summer at the Harbour")).height).toBe(300);
  expect((await onCanvas(page, "Summer at the Harbour")).offCentre).toBeLessThanOrEqual(1);
  await saved(page);
  await shot(page, "box-height-middle-1280");

  // The sent email: the same height, the words in the same place.
  expect(
    await sentAsCanvas(page, person, (sent) => inEmail(sent, "Summer at the Harbour")),
  ).toEqual(await onCanvas(page, "Summer at the Harbour"));
  await expect
    .poll(async () =>
      (
        await asPerson(
          person,
          person.workspaces.Harbour!,
          "GET",
          `/v1/templates/${template}/body-design`,
        )
      ).json(),
    )
    .toMatchObject({
      design: {
        elements: [{ style: { height: 300, verticalAlign: "middle" } }, { id: "el_after" }],
      },
    });

  // Bottom puts them at its bottom edge, on the canvas as sent.
  await position.selectOption({ label: "Bottom" });
  await saved(page);
  const bottom = await onCanvas(page, "Summer at the Harbour");
  // (Its padding, the Text's and its paragraph's margin below the words: 91 px off the middle.)
  expect(bottom.offCentre).toBeGreaterThan(80);
  expect(
    await sentAsCanvas(page, person, (sent) => inEmail(sent, "Summer at the Harbour")),
  ).toEqual(bottom);
  await position.selectOption({ label: "Middle" });
  await saved(page);

  // In the Inbox view, the banner is 300 px with its words in the middle.
  await showView(page, "Inbox");
  const inbox = await sentEmail(page, "Summer at the Harbour");
  const shown = await inEmail(inbox, "Summer at the Harbour");
  expect(shown.height).toBe(300);
  expect(shown.offCentre).toBeLessThanOrEqual(1);
  await shot(page, "box-height-inbox-1280");
  await showView(page, "Desktop");

  // Words that need more room than 300 px make the Box taller, on the canvas as sent.
  await asPerson(
    person,
    person.workspaces.Harbour!,
    "PUT",
    `/v1/templates/${template}/slots/el_words.text/en-US`,
    {
      value: `<p>Summer at the Harbour</p>${LONG}${LONG}`,
    },
  );
  await page.reload();
  await expect(card(page)).toBeVisible();
  const grown = await onCanvas(page, "Summer at the Harbour");
  expect(grown.height).toBeGreaterThan(300);
  const grownSent = await sentAsCanvas(page, person, (sent) =>
    inEmail(sent, "Summer at the Harbour"),
  );
  expect(grownSent.height).toBe(grown.height);
  await shot(page, "box-height-grown-1280");

  // Fit content takes the height and the position off.
  await selectBlock(page, /^Box/);
  await height.selectOption({ label: "Fit content (default)" });
  await expect(panel.getByRole("combobox", { name: "Content position" })).toHaveCount(0);
  await saved(page);
  const stored = (await (
    await asPerson(
      person,
      person.workspaces.Harbour!,
      "GET",
      `/v1/templates/${template}/body-design`,
    )
  ).json()) as { design: { elements: { style?: object }[] } };
  expect(stored.design.elements[0]!.style).not.toHaveProperty("height");
  expect(stored.design.elements[0]!.style).not.toHaveProperty("verticalAlign");
});

test("at 390 px, a banner 300 px tall with its words in the middle is that on the phone's canvas and in the Inbox view, and long words grow it", async ({
  page,
}) => {
  await routePicture(page);
  const person = await seedDesign(design({ height: 300, verticalAlign: "middle" }), words);
  await openDesigner(page, person, PHONE);
  await body(page).getByText("Summer at the Harbour").scrollIntoViewIfNeeded();
  const canvas = await onCanvas(page, "Summer at the Harbour");
  expect(canvas.height).toBe(300);
  expect(canvas.offCentre).toBeLessThanOrEqual(1);
  expect(
    await sentAsCanvas(page, person, (sent) => inEmail(sent, "Summer at the Harbour")),
  ).toEqual(canvas);
  await shot(page, "box-height-middle-390");

  await showView(page, "Inbox");
  const inbox = await sentEmail(page, "Summer at the Harbour");
  const shown = await inEmail(inbox, "Summer at the Harbour");
  expect(shown.height).toBe(300);
  expect(shown.offCentre).toBeLessThanOrEqual(1);
  await inbox.getByText("Summer at the Harbour").scrollIntoViewIfNeeded();
  await shot(page, "box-height-inbox-390");

  // Long words: taller than 300 on the phone, nothing cut off.
  await asPerson(
    person,
    person.workspaces.Harbour!,
    "PUT",
    `/v1/templates/${template}/slots/el_words.text/en-US`,
    {
      value: `<p>Summer at the Harbour</p>${LONG}`,
    },
  );
  await page.reload();
  await expect(card(page)).toBeVisible();
  const grown = await onCanvas(page, "Summer at the Harbour");
  expect(grown.height).toBeGreaterThan(300);
  expect(
    (await sentAsCanvas(page, person, (sent) => inEmail(sent, "Summer at the Harbour"))).height,
  ).toBe(grown.height);
  await shot(page, "box-height-grown-390");
});
