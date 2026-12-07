import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  designer,
  openDesigner,
  paletteItem,
  properties,
  saved,
  seedDesign,
  selectBlock,
  sentEmail,
  showView,
  template,
} from "./designer-kit.ts";
import { apiUrl, asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick, steadyPoint } from "./ui.ts";

/**
 * Text editing and the Properties panel's fields, as a manager meets them: links typed without
 * their https://, Insert a detail, a background picture uploaded, lists, where the text's
 * menus open, and the panel's words. Driven with the mouse and real keys, at a computer's width
 * and a phone's.
 */

const WIDE = { width: 1280, height: 860 };
const PHONE = { width: 390, height: 844 };

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/C-${name}.png`, animations: "disabled" });
}

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const design = [
  { id: "el_hi", type: "text" },
  { id: "el_cta", type: "button", url: "https://stayline.example/" },
  { id: "el_photo", type: "image", src: "https://livery.example/photo.png" },
  { id: "el_box", type: "section", children: [{ id: "el_in", type: "text" }] },
  {
    id: "el_cols",
    type: "columns",
    children: [[{ id: "el_l", type: "text" }], [{ id: "el_r", type: "text" }]],
  },
  {
    id: "el_if",
    type: "conditional",
    condition: { variable: "discount" },
    children: [{ id: "el_vip", type: "text" }],
  },
];
const words = {
  "el_hi.text": "<p>Hello there, welcome aboard</p>",
  "el_cta.label": "Book now",
  "el_photo.alt": "A photo",
  "el_in.text": "<p>In the box</p>",
  "el_l.text": "<p>Left</p>",
  "el_r.text": "<p>Right</p>",
  "el_vip.text": "<p>Your code</p>",
};

/** The canvas's text being edited. */
function editing(page: Page): Locator {
  return designer(page).locator('[role="textbox"][contenteditable="true"]');
}

function bar(page: Page): Locator {
  return designer(page).getByTestId("format-bar");
}

/** The box of `word` on the canvas, where a person sees it. */
async function boxOf(
  page: Page,
  word: string,
): Promise<{ x: number; y: number; width: number; height: number }> {
  await expect(body(page).getByText(word, { exact: false }).first()).toBeVisible();
  const box = await page.evaluate((wanted) => {
    const root = document.querySelector('[aria-label="Email"]');
    if (!root) return undefined;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const at = text.data.indexOf(wanted);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(text, at);
      range.setEnd(text, at + wanted.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    }
    return undefined;
  }, word);
  if (!box) throw new Error(`"${word}" isn't on the canvas`);
  return box;
}

async function clickWord(page: Page, word: string, count = 1): Promise<void> {
  const { x, y } = await steadyPoint(page, async () => {
    const box = await boxOf(page, word);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  });
  await page.mouse.move(x, y);
  if (count === 2) {
    // A double click of its own, not the third press of the click before it.
    await page.waitForTimeout(600);
    await page.mouse.dblclick(x, y);
  } else await page.mouse.click(x, y);
}

type Box = { x: number; y: number; width: number; height: number };
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function open(page: Page, person: SeededPerson, viewport = WIDE): Promise<void> {
  await openDesigner(page, person);
  await page.setViewportSize(viewport);
}

/** Types in a Properties field as a person does: a click, everything selected, the keys, Tab. */
async function typeIn(page: Page, field: Locator, text: string): Promise<void> {
  await field.scrollIntoViewIfNeeded();
  await mouseClick(page, field);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.keyboard.press("Tab");
}

test("a link typed without https:// gets it, in every link field; mailto:, tel:, http:// and details stay as typed, and nothing scolds", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  const panel = properties(page);

  // The Button's link.
  await selectBlock(page, 'Button "Book now"');
  const link = panel.getByLabel("Link", { exact: true });
  await typeIn(page, link, "stayline.example/hotel");
  await expect(link).toHaveValue("https://stayline.example/hotel");
  await expect(panel.locator('[id$="-problem"]')).toHaveCount(0);
  await shot(page, "M4-button-link-1280");
  for (const kept of [
    "mailto:hello@stayline.example",
    "tel:+3312345678",
    "http://stayline.example/old",
    "{{ discount }}",
    "#top",
  ]) {
    await typeIn(page, link, kept);
    await expect(link).toHaveValue(kept);
  }
  // An email address is a link to write to it.
  await typeIn(page, link, "hello@stayline.example");
  await expect(link).toHaveValue("mailto:hello@stayline.example");
  await typeIn(page, link, "stayline.example/rooms");
  await saved(page);

  // An Image's link.
  await selectBlock(page, 'Image "A photo"');
  const imageLink = panel.getByLabel("Link", { exact: true });
  await typeIn(page, imageLink, "stayline.example/photos");
  await expect(imageLink).toHaveValue("https://stayline.example/photos");

  // A Social icon's link.
  await paletteItem(page, "Social").click();
  const first = panel.getByRole("group", { name: "Icon 1 of 3: Facebook" });
  const social = first.getByLabel("Link", { exact: true });
  await typeIn(page, social, "facebook.com/stayline");
  await expect(social).toHaveValue("https://facebook.com/stayline");
  await expect(panel.locator('[id$="-problem"]')).toHaveCount(0);

  // A link on words of a text, from the formatting bar.
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await clickWord(page, "welcome", 2);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("welcome");
  await mouseClick(page, bar(page).getByRole("button", { name: "Link", exact: true }));
  const form = designer(page).getByRole("group", { name: "Link" });
  await expect(form.getByLabel("Link to")).toBeFocused();
  await page.keyboard.type("stayline.example/stay");
  await shot(page, "M4-text-link-1280");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect(editing(page).getByRole("link", { name: "welcome" })).toHaveAttribute(
    "href",
    "https://stayline.example/stay",
  );
  await saved(page);

  // What's stored is what the fields showed.
  const stored = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  const text = JSON.stringify(await stored.json());
  expect(text).toContain('"url":"https://stayline.example/rooms"');
  expect(text).toContain('"href":"https://stayline.example/photos"');
  expect(text).toContain('"href":"https://facebook.com/stayline"');
});

test("a link typed without https:// gets it on a phone too", async ({ page }) => {
  const person = await seedDesign(design, words);
  await open(page, person, PHONE);
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await clickWord(page, "welcome", 2);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("welcome");
  await mouseClick(page, bar(page).getByRole("button", { name: "Link", exact: true }));
  const form = designer(page).getByRole("group", { name: "Link" });
  await expect(form.getByLabel("Link to")).toBeFocused();
  await page.keyboard.type("stayline.example/stay");
  await shot(page, "M4-text-link-390");
  await page.keyboard.press("Enter");
  await expect(editing(page).getByRole("link", { name: "welcome" })).toHaveAttribute(
    "href",
    "https://stayline.example/stay",
  );
});

test("Insert a field lists the recipient's fields first and nothing of the Brand's look; a Box and a Social row have no such button", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await mouseClick(page, designer(page).getByRole("button", { name: "Insert a field" }));
  const menu = page.getByRole("menu", { name: "Fields" });
  await expect(menu).toBeVisible();
  const items = menu.getByRole("menuitem");
  // The recipient's own details first, then the Workspace's.
  await expect(items.nth(0)).toHaveAccessibleName("Insert Discount");
  await expect(items.nth(1)).toHaveAccessibleName("Insert First name");
  await expect(items.nth(2)).toHaveAccessibleName("Insert Name");
  await expect(menu.getByRole("menuitem", { name: "Insert Name", exact: true })).toBeVisible();
  for (const gone of [
    "Logo",
    "Primary colour",
    "Background colour",
    "Card colour",
    "Text colour",
  ]) {
    await expect(menu.getByRole("menuitem", { name: `Insert ${gone}`, exact: true })).toHaveCount(
      0,
    );
  }
  await expect(menu.getByRole("group", { name: "Brand" })).toHaveCount(0);
  await shot(page, "M5-menu-1280");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A Conditional block's detail is one of the same list.
  await selectBlock(page, /^Conditional block/);
  const detail = properties(page).getByRole("combobox", { name: "Field", exact: true });
  const options = await detail.locator("option").allTextContents();
  expect(options).toContain("First name");
  expect(options).toContain("Discount");
  for (const gone of [
    "Header image address",
    "Font family",
    "Time zone",
    "Reply to",
    "Logo address",
  ]) {
    expect(options.map((option) => option.toLowerCase())).not.toContain(gone.toLowerCase());
  }
  await shot(page, "M5-conditional-1280");

  // Nothing to put a detail in: no button for it.
  await selectBlock(page, "Box");
  await expect(properties(page).getByRole("heading", { name: "Box" })).toBeVisible();
  await expect(properties(page).getByRole("button", { name: "Insert a field" })).toHaveCount(0);
  await paletteItem(page, "Social").click();
  await expect(properties(page).getByRole("heading", { name: "Social (3 icons)" })).toBeVisible();
  await expect(properties(page).getByRole("button", { name: "Insert a field" })).toHaveCount(0);
});

/** A new email made in the editor from Blank, as "New email" makes it, opened in the designer. */
async function openNewEmail(page: Page, viewport = WIDE): Promise<SeededPerson> {
  const person = await seedDesign(design, words);
  const workspace = person.workspaces.Harbour!;
  await asPerson(person, workspace, "PUT", "/v1/templates/spring_offer", {
    schema: { type: "object", properties: {} },
    sample: {},
    name: "Spring offer",
    source: "editor",
    starter: "blank",
  });
  await asPerson(person, workspace, "PUT", "/v1/templates/spring_offer/slots/el_text.text/en-US", {
    value: "<p>Hello there, welcome aboard</p>",
  });
  await openDesigner(page, person);
  await page.goto(`/w/${workspace}/templates/spring_offer`);
  await expect(body(page).getByText("welcome aboard")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.setViewportSize(viewport);
  return person;
}

for (const [size, viewport] of [
  ["1280", WIDE],
  ["390", PHONE],
] as const) {
  test(`a new email has a First name to insert, and "Add a field" makes another without leaving the designer, put where the cursor was (${size})`, async ({
    page,
  }) => {
    const person = await openNewEmail(page, viewport);
    const address = page.url();
    await clickWord(page, "welcome");
    await expect(editing(page)).toBeFocused();
    // The cursor goes to the start of the text.
    await page.keyboard.press("ControlOrMeta+ArrowUp");
    await page.keyboard.press("Home");
    const picker = designer(page).getByRole("button", { name: "Insert a field" });
    await picker.scrollIntoViewIfNeeded();
    await mouseClick(page, picker);
    const menu = page.getByRole("menu", { name: "Fields" });
    await expect(menu.getByRole("menuitem").first()).toHaveAccessibleName("Insert First name");
    await mouseClick(page, menu.getByRole("menuitem", { name: "Add a field…" }));
    const form = page.getByRole("form", { name: "New field" });
    await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
    await page.keyboard.type("Booking date");
    await page.keyboard.press("Tab");
    await page.keyboard.type("12 May");
    await shot(page, `M5-add-detail-${size}`);
    await page.keyboard.press("Enter");
    await expect(form).toBeHidden();
    expect(page.url()).toBe(address);
    // The detail is in the text, where the cursor was: before its first word, as its example.
    const chip = editing(page).locator("[data-liquid]").first();
    await expect(chip).toHaveText("12 May");
    await expect(chip).toHaveAttribute("title", /Booking date/);
    await expect(editing(page)).toHaveText(/^\s*12 May\s*Hello there, welcome aboard/);
    await saved(page);
    await shot(page, `M5-detail-inserted-${size}`);

    // It's one of the email's details from now on, with its example.
    const listed = await asPerson(person, person.workspaces.Harbour!, "GET", "/v1/templates");
    const { templates } = (await listed.json()) as {
      templates: { key: string; schema: { properties: object }; sample: object }[];
    };
    const email = templates.find((one) => one.key === "spring_offer")!;
    expect(email.schema.properties).toMatchObject({
      firstName: { type: "string", title: "First name" },
      bookingDate: { type: "string", title: "Booking date" },
    });
    expect(email.sample).toMatchObject({ bookingDate: "12 May" });
    await mouseClick(page, picker);
    await expect(menu.getByRole("menuitem", { name: "Insert Booking date" })).toBeVisible();
    // A name it has already isn't made twice.
    await mouseClick(page, menu.getByRole("menuitem", { name: "Add a field…" }));
    await page.keyboard.type("booking date");
    await expect(form.getByRole("button", { name: "Add and insert" })).toBeDisabled();
    await expect(form).toContainText("This email already has a field with this name");
  });
}

test("a Box's background picture, and a row's, are uploaded from Properties", async ({ page }) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  const panel = properties(page);
  const uploaded = new RegExp(`${apiUrl}/images/[0-9a-f-]+/[0-9a-f]{64}\\.png`);

  await selectBlock(page, "Box");
  await panel
    .getByRole("combobox", { name: "Background image", exact: true })
    .selectOption({ label: "Another image" });
  await expect(panel.getByRole("button", { name: "Upload image" })).toBeVisible();
  await shot(page, "M7-box-upload-empty-1280");
  await panel
    .getByLabel("Image file")
    .setInputFiles({ name: "terrace.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.getByText("Uploaded: terrace.png")).toBeVisible();
  const box = body(page).getByRole("button", { name: "Box (background image)", exact: true });
  await expect(box).toBeVisible();
  await expect
    .poll(() =>
      body(page).evaluate((list) =>
        [...list.querySelectorAll<HTMLElement>("*")]
          .map((node) => getComputedStyle(node).backgroundImage)
          .filter((image) => image.includes("/images/"))
          .join(" "),
      ),
    )
    .toMatch(uploaded);
  // Its address is still there to paste one, folded away while the picture is an upload.
  await expect(panel.getByLabel("Background image address", { exact: true })).toBeHidden();
  await mouseClick(page, panel.getByText("Use an image address instead"));
  await expect(panel.getByLabel("Background image address", { exact: true })).toHaveValue(uploaded);
  await saved(page);
  await shot(page, "M7-box-uploaded-1280");

  await selectBlock(page, /^2 columns/);
  await panel
    .getByRole("combobox", { name: "Row background image", exact: true })
    .selectOption({ label: "Another image" });
  await panel
    .getByLabel("Image file")
    .setInputFiles({ name: "sea.png", mimeType: "image/png", buffer: PNG });
  await expect(panel.getByText("Uploaded: sea.png")).toBeVisible();
  await saved(page);
  await shot(page, "M7-row-uploaded-1280");
  const stored = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  const text = JSON.stringify(await stored.json());
  expect(text.match(/"backgroundImage":"[^"]+\/images\/[^"]+\.png"/g)).toHaveLength(2);
});

test("Enter on an empty bullet leaves the list", async ({ page }) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await mouseClick(page, bar(page).getByRole("button", { name: "Bulleted list", exact: true }));
  await page.keyboard.type("Towels");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Breakfast");
  await page.keyboard.press("Enter");
  await expect(editing(page).locator("li")).toHaveCount(3);
  // The empty bullet's Enter ends the list: what's typed next is a paragraph under it.
  await page.keyboard.press("Enter");
  await page.keyboard.type("See you soon");
  await expect(editing(page).locator("li")).toHaveCount(2);
  await expect(editing(page).locator("ul + p")).toHaveText("See you soon");
  await expect(bar(page).getByRole("button", { name: "Bulleted list" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await shot(page, "bullets-1280");
});

for (const [size, viewport] of [
  ["1280", WIDE],
  ["390", PHONE],
] as const) {
  test(`the text's menus, its link form and Insert a field open clear of the line being edited (${size})`, async ({
    page,
  }) => {
    const person = await seedDesign(design, words);
    await open(page, person, viewport);
    await clickWord(page, "welcome");
    await expect(editing(page)).toBeFocused();
    const line = async () => (await editing(page).locator("p").first().boundingBox())!;
    const clear = async (popover: Locator, name: string) => {
      await expect(popover).toBeVisible();
      // Placed, then measured once it stays put.
      let box = (await popover.boundingBox())!;
      await expect(async () => {
        const next = (await popover.boundingBox())!;
        const still = next.x === box.x && next.y === box.y;
        box = next;
        expect(still).toBe(true);
      }).toPass();
      expect(overlap(box, await line()), `${name} covers the line`).toBe(false);
      // All of it is on screen.
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      await shot(page, `popover-${name}-${size}`);
    };

    await mouseClick(page, bar(page).getByRole("button", { name: /^Text style/ }));
    await clear(page.getByRole("menu", { name: "Text style" }), "style");
    await page.keyboard.press("Escape");

    await mouseClick(page, bar(page).getByRole("button", { name: /^Alignment/ }));
    await clear(page.getByRole("menu", { name: "Alignment" }), "alignment");
    await page.keyboard.press("Escape");

    await mouseClick(page, bar(page).getByRole("button", { name: "Colour of the selected text" }));
    await clear(page.getByRole("group", { name: "Text colour" }), "colour");
    await page.keyboard.press("Escape");

    await mouseClick(page, bar(page).getByRole("button", { name: "Link", exact: true }));
    await clear(designer(page).getByRole("group", { name: "Link" }), "link");
    await page.keyboard.press("Escape");

    await mouseClick(page, designer(page).getByRole("button", { name: "Insert a field" }));
    await clear(page.getByRole("menu", { name: "Fields" }), "details");
  });
}

test("the text's colour offers the Brand's colours before the colour picker", async ({ page }) => {
  const person = await seedDesign(design, words, { primaryColor: "#0a7d5c" });
  await open(page, person);
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await clickWord(page, "welcome", 2);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("welcome");
  await mouseClick(page, bar(page).getByRole("button", { name: "Colour of the selected text" }));
  const colours = page.getByRole("group", { name: "Text colour" });
  const brand = colours.getByRole("group", { name: "From your Brand" });
  for (const name of ["Primary", "Text", "Card", "Background"]) {
    await expect(brand.getByRole("button", { name, exact: true })).toBeVisible();
  }
  // The Brand's colours come first: above the picker for any other colour.
  const swatches = (await brand.boundingBox())!;
  const picker = (await colours.getByLabel("Another colour").boundingBox())!;
  expect(swatches.y + swatches.height).toBeLessThanOrEqual(picker.y);
  await shot(page, "text-colour-1280");
  await mouseClick(page, brand.getByRole("button", { name: "Primary", exact: true }));
  await expect(colours).toBeHidden();
  await expect(editing(page).locator("span", { hasText: "welcome" })).toHaveCSS(
    "color",
    "rgb(10, 125, 92)",
  );
});

test("a Social row's panel: an image address only for a custom icon, Move left and Move right, and a word about links still to fill in", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  const panel = properties(page);
  await selectBlock(page, 'Text "Hello there, welcome aboard"');
  await paletteItem(page, "Social").click();
  await expect(panel.getByRole("heading", { name: "Social (3 icons)" })).toBeVisible();

  // A new row's links go to each network's front page: said, until they're the Workspace's own.
  const first = panel.getByRole("group", { name: "Icon 1 of 3: Facebook" });
  const hint = "Put your own Facebook page's address here";
  await expect(first.getByText(hint)).toBeVisible();
  await expect(
    panel.getByText("3 icons still link to the network, not to your page"),
  ).toBeVisible();
  await expect(first.getByRole("textbox", { name: "Icon image address" })).toHaveCount(0);
  await expect(first.getByRole("button", { name: "Move left" })).toBeDisabled();
  await expect(first.getByRole("button", { name: "Move right" })).toBeEnabled();
  await shot(page, "social-new-1280");
  await typeIn(page, first.getByLabel("Link", { exact: true }), "facebook.com/stayline");
  await expect(first.getByText(hint)).toHaveCount(0);
  await expect(
    panel.getByText("2 icons still link to the network, not to your page"),
  ).toBeVisible();

  // Nothing in the panel is cut short at its width.
  const cut = await panel.evaluate((node) =>
    [...node.querySelectorAll<HTMLElement>("label, legend, button, span, p, option")]
      .filter((one) => one.offsetWidth > 0 && one.scrollWidth > one.offsetWidth + 1)
      .filter((one) => getComputedStyle(one).overflowX !== "visible")
      .map((one) => one.textContent),
  );
  expect(cut).toEqual([]);

  // Moved with the mouse: Facebook goes right, Instagram is first.
  await mouseClick(page, first.getByRole("button", { name: "Move right" }));
  await expect(panel.getByRole("group", { name: "Icon 1 of 3: Instagram" })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Icon 2 of 3: Facebook" })).toBeVisible();

  // A custom icon has its picture to give.
  const third = panel.getByRole("group", { name: "Icon 3 of 3: X" });
  await third.getByLabel("Icon 3", { exact: true }).selectOption({ label: "Custom" });
  const custom = panel.getByRole("group", { name: "Icon 3 of 3: Custom" });
  // Uploaded, or (folded away) given by its address.
  await expect(custom.getByRole("button", { name: "Upload icon" })).toBeVisible();
  await mouseClick(page, custom.getByText("Use an image address instead"));
  await expect(custom.getByRole("textbox", { name: "Icon image address" })).toBeVisible();
  await custom.scrollIntoViewIfNeeded();
  await shot(page, "social-custom-1280");
});

test("a Box's space inside and corners are in plain sight, its border's colour only once it has a border; a Button's space is inside it and around it", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  const panel = properties(page);
  await selectBlock(page, "Box");
  const advanced = panel.locator("details").filter({ hasText: "Advanced" });
  await expect(advanced).not.toHaveAttribute("open");
  await expect(panel.getByRole("combobox", { name: "Space inside", exact: true })).toBeVisible();
  await expect(panel.getByLabel("Corners", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Border", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Border colour", { exact: true })).toHaveCount(0);
  await shot(page, "box-panel-1280");
  await panel.getByLabel("Border", { exact: true }).selectOption({ label: "Thin" });
  await expect(panel.getByLabel("Border colour", { exact: true })).toBeVisible();
  await panel.getByLabel("Border colour", { exact: true }).scrollIntoViewIfNeeded();
  await shot(page, "box-border-1280");
  await panel.getByLabel("Border", { exact: true }).selectOption({ label: "None (default)" });
  await expect(panel.getByLabel("Border colour", { exact: true })).toHaveCount(0);

  await selectBlock(page, 'Button "Book now"');
  await mouseClick(
    page,
    panel.locator("details").filter({ hasText: "Advanced" }).locator("summary"),
  );
  await expect(panel.getByRole("combobox", { name: "Space inside", exact: true })).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Space around", exact: true })).toBeVisible();
  await expect(panel.getByLabel("Border colour", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/padding/i)).toHaveCount(0);
  await panel.getByRole("combobox", { name: "Space around", exact: true }).scrollIntoViewIfNeeded();
  await shot(page, "button-space-1280");
});

// A phone changes an email's words, not its design: a Box, which has only a look, shows no panel
// of settings there, and a Button's shows its words to change.
test("at a phone's width a Box has no panel, and a Button's has its label", async ({ page }) => {
  const person = await seedDesign(design, words);
  await open(page, person, PHONE);
  const panel = properties(page);
  await selectBlock(page, "Box");
  await expect(panel).toBeHidden();
  await selectBlock(page, 'Button "Book now"');
  await expect(panel.getByRole("textbox", { name: "Button label" })).toBeEditable();
  await shot(page, "button-panel-390");
});

test("the Inbox view opened right after an edit never shows the email from before it", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await open(page, person);
  // Seen once, the sent email is kept to show again.
  await sentEmail(page, "welcome aboard");
  await showView(page, "Desktop");
  await clickWord(page, "welcome");
  await expect(editing(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" tonight");
  await saved(page);
  // The next render takes a while: what shows meanwhile isn't the email without the edit.
  await page.route("**/v1/preview", async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  await showView(page, "Inbox");
  const opened = 'iframe[title="The opened email, in dark mode"]';
  await expect(designer(page).getByText("Rendering…")).toBeVisible();
  await expect(page.locator(opened)).toHaveCount(0);
  await expect(page.frameLocator(opened).getByText("welcome aboard tonight")).toBeVisible();
});
