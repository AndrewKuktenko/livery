import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, publish, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import {
  backToCanvas,
  changesItem,
  goTo,
  mouseClick,
  pointAtBlockOf,
  openColour,
  openTemplateNamed,
  SENT_EMAIL,
  showDeveloperDetails,
  showSentEmail,
  WAITING,
} from "./ui.ts";

const template = "booking.confirmed";
const booking = {
  template,
  schema: {
    type: "object",
    properties: {
      guest: { type: "object", properties: { firstName: { type: "string" } } },
      bookingUrl: { type: "string" },
      discount: { type: "string" },
      nights: {
        type: "array",
        items: {
          type: "object",
          properties: { name: { type: "string" }, rate: { type: "string" } },
        },
      },
    },
  },
  sample: {
    guest: { firstName: "Ada" },
    bookingUrl: "https://stayline.example/bookings/B-1042",
    discount: "SAVE10",
    nights: [
      { name: "Friday", rate: "$180" },
      { name: "Saturday", rate: "$195" },
    ],
  },
  slots: { subject: "Your booking", body: "<p>Classic body for {{ guest.firstName }}</p>" },
};

// Tall enough that the palette, the whole body and the properties are on screen together.
test.use({ viewport: { width: 1280, height: 1600 } });

async function seedStayline(): Promise<SeededPerson> {
  return seedPerson({ Stayline: booking });
}

async function api(person: SeededPerson, method: string, path: string, payload?: unknown) {
  return asPerson(person, person.workspaces.Stayline!, method, path, payload);
}

/** A design the API stores, with each Element's en-US text. */
async function seedDesign(
  person: SeededPerson,
  elements: object[],
  texts: Record<string, string>,
): Promise<void> {
  await api(person, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements },
  });
  for (const [slot, value] of Object.entries(texts)) {
    await api(person, "PUT", `/v1/templates/${template}/slots/${slot}/en-US`, { value });
  }
}

async function openTemplate(page: Page): Promise<void> {
  await openTemplateNamed(page, template);
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page) {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

/** The top-level Elements of the body, by their names. */
function topLevel(page: Page) {
  return body(page).locator(":scope > li[aria-label]");
}

function properties(page: Page) {
  return designer(page).getByRole("region", { name: "Properties" });
}

function preview(page: Page) {
  return page.frameLocator(SENT_EMAIL);
}

/** Drags with the mouse, as dnd-kit's pointer sensor needs: press, move a little, move, release. */
async function drag(page: Page, source: Locator, target: Locator, where: "middle" | "end") {
  // The canvas settles first: the email's header, drawn above the blocks once the Layout and
  // the Brand load, moves them down.
  await page.waitForLoadState("networkidle");
  // In the middle of the screen, away from the edges where dnd-kit scrolls the page.
  await target.evaluate((element) => element.scrollIntoView({ block: "center" }));
  let to = await target.boundingBox();
  for (let tries = 0; tries < 20; tries++) {
    await page.waitForTimeout(50);
    const again = await target.boundingBox();
    if (again && to && again.y === to.y && again.height === to.height) break;
    to = again;
  }
  const from = await source.boundingBox();
  if (!from || !to) throw new Error("Nothing to drag from or to");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 12, from.y + from.height / 2 + 12, { steps: 4 });
  // To the target, as a person moves there; while something is dragged each list opens room at
  // its end to drop into, which moves what's under them, so once the target is still it's
  // measured again and aimed at as it's seen.
  const aim = (box: { y: number; height: number }) =>
    where === "end" ? box.y + box.height - 8 : box.y + box.height / 2;
  await page.mouse.move(to.x + to.width / 2, aim(to), { steps: 12 });
  // (Only a list's end: a block aimed at moves aside as the list makes room, as it should.)
  if (where === "end") {
    for (let tries = 0; tries < 20; tries++) {
      await page.waitForTimeout(50);
      const again = await target.boundingBox();
      if (again && again.y === to.y && again.height === to.height) break;
      to = again ?? to;
    }
    await page.mouse.move(to.x + to.width / 2, aim(to), { steps: 4 });
  }
  await page.mouse.up();
  // dnd-kit ignores a click for a moment after a drop; no hand clicks that fast.
  await page.waitForTimeout(100);
}

/** The Template's Body design route, to fail its reads or saves. */
function isDesignPath(url: URL): boolean {
  return url.pathname.endsWith(`/templates/${template}/body-design`);
}

/** Opens the selected Element's "More style options" (spacing, borders, fine typography). */
async function openMoreStyles(page: Page): Promise<void> {
  const more = properties(page).locator("details").filter({ hasText: "Advanced" });
  if ((await more.getAttribute("open")) === null) {
    await more.locator("summary").click();
  }
}

/**
 * Opens the palette's Advanced: Conditional block, and (developer details on) HTML and Repeat for
 * each….
 */
async function openAdvancedPalette(page: Page): Promise<void> {
  await showDeveloperDetails(page);
  const advanced = designer(page)
    .getByRole("region", { name: "Blocks" })
    .locator("details")
    .filter({ hasText: "Advanced" });
  if ((await advanced.getAttribute("open")) === null) await advanced.locator("summary").click();
}

function paletteItem(page: Page, name: string) {
  return designer(page)
    .getByRole("region", { name: "Blocks" })
    .getByRole("button", { name, exact: true });
}

test("drag in each Element type, into the body, a column and a conditional", async ({ page }) => {
  const person = await seedStayline();
  await signIn(page, person);
  await openTemplate(page);

  // A Template without a design opens with one: its logo, its body text and a footer.
  await expect(topLevel(page)).toHaveCount(3);
  await expect(body(page)).toContainText("Classic body for Ada");

  await openAdvancedPalette(page);
  for (const type of [
    "Button",
    "Image",
    "Divider",
    "Spacer",
    "Columns",
    "Conditional block",
    "Text",
  ]) {
    await drag(page, paletteItem(page, type), body(page), "end");
  }
  await expect(topLevel(page)).toHaveCount(10);
  const names = await topLevel(page).evaluateAll((items) =>
    items.map((item) => item.getAttribute("aria-label")),
  );
  expect(names).toEqual([
    "Logo",
    'Text "Classic body for Guest first name"',
    'Text "Questions? Just reply to this email."',
    'Button "Button"',
    "Image",
    "Divider",
    "Spacer",
    "2 columns",
    "Conditional block: if Guest first name is filled in",
    'Text "Write your text here."',
  ]);

  // Columns and conditionals take Elements too.
  await drag(
    page,
    paletteItem(page, "Text"),
    body(page).getByRole("list", { name: "Column 2 of 2 columns" }),
    "end",
  );
  await drag(
    page,
    paletteItem(page, "Button"),
    body(page).getByRole("list", { name: "Shown if Guest first name is filled in" }),
    "end",
  );
  await expect(
    body(page).getByRole("list", { name: "Column 2 of 2 columns" }).getByRole("listitem"),
  ).toHaveCount(1);
  await expect(
    body(page)
      .getByRole("list", { name: "Shown if Guest first name is filled in" })
      .getByRole("listitem"),
  ).toHaveCount(1);

  // Saved as a draft, Element by Element.
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const stored = (await (
    await api(person, "GET", `/v1/templates/${template}/body-design`)
  ).json()) as { design: { elements: { type: string; children?: unknown[] }[] } };
  expect(stored.design.elements.map((element) => element.type)).toEqual([
    "logo",
    "text",
    "text",
    "button",
    "image",
    "divider",
    "spacer",
    "columns",
    "conditional",
    "text",
  ]);
});

test("a new Element goes after the selected one, or at the end with none selected, and is highlighted", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_first", type: "text" },
      { id: "el_second", type: "text" },
    ],
    { "el_first.text": "First", "el_second.text": "Second" },
  );
  await signIn(page, person);
  await openTemplate(page);
  const order = () =>
    topLevel(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));

  await paletteItem(page, "Divider").click();
  await expect.poll(order).toEqual(['Text "First"', 'Text "Second"', "Divider"]);
  await expect(topLevel(page).last()).toHaveAttribute("data-just-added", "true");
  await expect(topLevel(page).last()).not.toHaveAttribute("data-just-added");

  await body(page).getByRole("button", { name: 'Text "First"', exact: true }).click();
  await paletteItem(page, "Spacer").click();
  await expect.poll(order).toEqual(['Text "First"', "Spacer", 'Text "Second"', "Divider"]);
});

test("Mobile narrows the canvas to a phone's width, and a reload opens on Desktop", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  const canvas = page.getByTestId("email-body");
  await designer(page).getByRole("button", { name: "Mobile", exact: true }).click();
  await expect.poll(async () => (await canvas.boundingBox())?.width).toBe(375);
  // In the same phone as the sent email's preview.
  await expect(designer(page).getByTestId("phone-frame")).toBeVisible();
  // Mobile is for this email while it's open: a reload opens it on Desktop again.
  await page.reload();
  await expect(
    designer(page).getByRole("button", { name: "Desktop", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("reorder with the keyboard, delete, then undo and redo", async ({ page }) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_first", type: "text" },
      { id: "el_second", type: "text" },
      { id: "el_rule", type: "divider" },
    ],
    { "el_first.text": "First", "el_second.text": "Second" },
  );
  await signIn(page, person);
  await openTemplate(page);
  const order = () =>
    topLevel(page).evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  await expect.poll(order).toEqual(['Text "First"', 'Text "Second"', "Divider"]);

  // Space picks the Element up, the arrow moves it, Space drops it; dnd-kit says each step.
  const handle = body(page).getByRole("button", { name: 'Move Text "Second"' });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status").filter({ hasText: "Picked up" })).toContainText(
    'Picked up Text "Second"',
  );
  // dnd-kit listens for the arrow keys a moment after the pick-up; nothing is above the first.
  await expect(async () => {
    await page.keyboard.press("ArrowUp");
    await expect(page.getByRole("status").filter({ hasText: "will go to" })).toContainText(
      'Text "Second" will go to position 1 of 3 in the email',
      { timeout: 250 },
    );
  }).toPass();
  await page.keyboard.press("Space");
  await expect(page.getByRole("status").filter({ hasText: "dropped" })).toContainText(
    'Text "Second" was dropped at position 1 of 3 in the email',
  );
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"', "Divider"]);

  await body(page).getByRole("button", { name: "Divider", exact: true }).click();
  await page.getByTestId("move-handles").getByRole("button", { name: "Delete Divider" }).click();
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"']);

  const toolbar = designer(page).getByRole("toolbar", { name: "Designer" });
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"', "Divider"]);
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect.poll(order).toEqual(['Text "First"', 'Text "Second"', "Divider"]);
  await toolbar.getByRole("button", { name: "Redo" }).click();
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"', "Divider"]);
  await toolbar.getByRole("button", { name: "Redo" }).click();
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"']);

  // A deleted Element's text comes back with it.
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await page.reload();
  await expect.poll(order).toEqual(['Text "Second"', 'Text "First"', "Divider"]);
});

test("variables in text and a URL, a conditional, and the preview matches", async ({ page }) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_greeting", type: "text" },
      { id: "el_cta", type: "button", url: "https://stayline.example" },
      {
        id: "el_offer",
        type: "conditional",
        condition: { variable: "bookingUrl" },
        children: [{ id: "el_code", type: "text" }],
      },
    ],
    { "el_greeting.text": "Hello", "el_cta.label": "Open", "el_code.text": "Use your code" },
  );
  await signIn(page, person);
  await openTemplate(page);

  // Text, with a variable at the cursor.
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const text = designer(page).getByLabel("Text", { exact: true });
  await text.fill("Welcome, ");
  await designer(page).getByRole("button", { name: "Insert a field" }).click();
  await designer(page).getByRole("menuitem", { name: "Insert Guest first name" }).click();
  await expect(text).toHaveText("Welcome, Ada");
  await expect(text.locator(".liquid-chip")).toHaveText("Ada");

  // A button's label and its link, from the variable picker.
  await body(page).getByRole("button", { name: 'Button "Open"', exact: true }).click();
  await properties(page).getByLabel("Button label", { exact: true }).fill("See your booking");
  const url = properties(page).getByLabel("Link", { exact: true });
  await url.fill("");
  await designer(page).getByRole("button", { name: "Insert a field" }).click();
  await designer(page).getByRole("menuitem", { name: "Insert Booking URL" }).click();
  await expect(url).toHaveValue("{{ bookingUrl }}");

  // The conditional shows its text only when there's a discount.
  await body(page)
    .getByRole("button", { name: "Conditional block: if Booking url is filled in", exact: true })
    .click();
  await properties(page).getByLabel("Field", { exact: true }).selectOption("discount");
  await properties(page).getByLabel("Show when").selectOption({ label: "it is exactly" });
  await properties(page).getByLabel("Value").fill("SAVE10");
  await body(page).getByRole("button", { name: 'Text "Use your code"', exact: true }).click();
  await designer(page).getByLabel("Text", { exact: true }).fill("Use code {{ discount }}");

  // The preview is the compiled email, with the sample data.
  await showSentEmail(page);
  await expect(preview(page).getByText("Welcome, Ada")).toBeVisible();
  await expect(preview(page).getByRole("link", { name: "See your booking" })).toHaveAttribute(
    "href",
    "https://stayline.example/bookings/B-1042",
  );
  await expect(preview(page).getByText("Use code SAVE10")).toBeVisible();
  await expect(preview(page).getByText("Classic body")).toHaveCount(0);

  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  const slots = (await (await api(person, "GET", `/v1/templates/${template}/slots`)).json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  expect(slots.locales["en-US"]?.["el_greeting.text"]?.value).toBe(
    "Welcome, {{ guest.firstName }}",
  );
});

test("the designer is usable at tablet width; on a phone its Elements are fixed and their text still changes", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hello", type: "text" }], { "el_hello.text": "Designed" });
  await signIn(page, person);
  await openTemplate(page);

  await page.setViewportSize({ width: 820, height: 1100 });
  await expect(paletteItem(page, "Divider")).toBeVisible();
  await drag(page, paletteItem(page, "Divider"), body(page), "end");
  await expect(topLevel(page)).toHaveCount(2);
  await body(page).getByRole("button", { name: 'Text "Designed"', exact: true }).click();
  await expect(designer(page).getByLabel("Text", { exact: true })).toBeEditable();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(designer(page)).toContainText(
    "Open this page on a wider screen to arrange the design. Here you can change its text.",
  );
  await expect(designer(page).getByRole("region", { name: "Blocks" })).toHaveCount(0);
  await expect(body(page).getByRole("button", { name: /^Move / })).toHaveCount(0);
  // Still selected: its text is edited in place.
  await expect(properties(page).getByRole("button", { name: /^Delete / })).toHaveCount(0);
  await designer(page).getByLabel("Text", { exact: true }).fill("Designed on a phone");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  const slots = (await (await api(person, "GET", `/v1/templates/${template}/slots`)).json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  expect(slots.locales["en-US"]?.["el_hello.text"]?.value).toBe("Designed on a phone");
});

test('from the keyboard, the "+" of an empty column or conditional adds into it, the palette then adds after that, and says where', async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_hi", type: "text" },
      { id: "el_row", type: "columns", children: [[], []] },
      {
        id: "el_if",
        type: "conditional",
        condition: { variable: "discount" },
        children: [],
      },
    ],
    { "el_hi.text": "Hi" },
  );
  await signIn(page, person);
  await openTemplate(page);
  const said = designer(page)
    .getByRole("status")
    .filter({ hasText: /added\.$|can't go/ });

  /** The "+" in the middle of the empty list `name`, from the keyboard: its menu's `block`. */
  const addInto = async (name: string, block: string) => {
    await body(page)
      .getByRole("button", { name: `Add a block here, at position 1 in ${name}` })
      .focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Add a block here" });
    await menu.getByRole("menuitem", { name: block, exact: true }).focus();
    await page.keyboard.press("Enter");
  };
  await addInto("Column 2 of 2 columns", "Text");
  // Said only to screen readers; the canvas highlights the new Element.
  await expect(said).toHaveText("Text added.");
  await expect(said).toHaveClass(/sr-only/);
  // Selected now (its text open, ready to type over), the new block is where the palette adds
  // next: after it, in the column.
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeFocused();
  await paletteItem(page, "Divider").focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Divider added.");

  await addInto("Shown if Discount is filled in", "Button");
  await expect(said).toHaveText("Button added.");

  const column = body(page).getByRole("list", { name: "Column 2 of 2 columns" });
  await expect(column.getByRole("listitem")).toHaveCount(2);
  const conditional = body(page).getByRole("list", { name: "Shown if Discount is filled in" });
  await expect(conditional.getByRole("listitem")).toHaveCount(1);
});

test("from the keyboard, an Element moves into a column and into a conditional", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_row", type: "columns", children: [[], []] },
      { id: "el_a", type: "text" },
      {
        id: "el_if",
        type: "conditional",
        condition: { variable: "discount" },
        children: [],
      },
      { id: "el_b", type: "text" },
    ],
    { "el_a.text": "Alpha", "el_b.text": "Beta" },
  );
  await signIn(page, person);
  await openTemplate(page);
  const status = (text: string) => page.getByRole("status").filter({ hasText: text });

  /**
   * Picks up `name`, presses `keys` one by one, and drops it once dnd-kit says it will go to
   * `where`; returns what dnd-kit said after each key.
   */
  async function move(name: string, keys: string[], where: string) {
    await body(page)
      .getByRole("button", { name: `Move ${name}` })
      .focus();
    await page.keyboard.press("Space");
    await expect(status("Picked up")).toContainText(`Picked up ${name}`);
    const heard: string[] = [];
    for (const [index, key] of keys.entries()) {
      if (index === 0) {
        // dnd-kit listens for the arrow keys a moment after the pick-up.
        await expect(async () => {
          await page.keyboard.press(key);
          await expect(status("will go to")).toBeVisible({ timeout: 250 });
        }).toPass();
      } else await page.keyboard.press(key);
      // dnd-kit says where it will go once it has measured the move.
      await page.waitForTimeout(300);
      heard.push((await status("will go to").textContent()) ?? "");
    }
    expect(heard.at(-1), heard.join(" | ")).toContain(`will go to ${where}`);
    await page.keyboard.press("Space");
    await expect(status("dropped")).toContainText(`was dropped at ${where}`);
  }

  // Up from under the row is its first column: the row's top left corner is that column's.
  await move('Text "Alpha"', ["ArrowUp"], "position 1 of 1 in Column 1 of 2 columns");
  await expect(
    body(page).getByRole("list", { name: "Column 1 of 2 columns" }).getByRole("listitem"),
  ).toHaveCount(1);
  await move('Text "Beta"', ["ArrowUp"], "position 1 of 1 in Shown if Discount is filled in");
  await expect(
    body(page).getByRole("list", { name: "Shown if Discount is filled in" }).getByRole("listitem"),
  ).toHaveCount(1);
});

test("a Section with a background image, colour and corners holds a Text with its own font size, and the preview has them", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  await expect(topLevel(page)).toHaveCount(1);

  // Added after the selected Element, and selected.
  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await paletteItem(page, "Box").click();
  await expect(topLevel(page)).toHaveCount(2);
  await expect(properties(page).getByRole("heading", { name: "Box" })).toBeVisible();
  const section = body(page).getByRole("list", { name: "Box", exact: true });
  await expect(section).toContainText("Drop blocks here or");

  const image = "https://cdn.stayline.example/buildings/harbour.jpg";
  await properties(page)
    .getByRole("combobox", { name: "Background image" })
    .selectOption({ label: "Another image" });
  // Uploaded, or (asked for) pasted as an address.
  await properties(page).getByText("Use an image address instead").click();
  await properties(page).getByLabel("Background image address", { exact: true }).fill(image);
  // Its name says it has one, here and in the body.
  await expect(
    properties(page).getByRole("heading", { name: "Box (background image)" }),
  ).toBeVisible();
  await properties(page).getByLabel("Image fit").selectOption({ label: "Contain" });
  await properties(page).getByLabel("Image position").selectOption({ label: "Top" });
  await openColour(properties(page), "Background colour");
  await properties(page).getByLabel("Background colour", { exact: true }).fill("#1f2937");
  await openMoreStyles(page);
  await properties(page)
    .getByLabel("Corners", { exact: true })
    .selectOption({ label: "Very rounded" });
  // A border's colour shows once there's a border.
  await properties(page).getByLabel("Border", { exact: true }).selectOption({ label: "Medium" });
  await openColour(properties(page), "Border colour");
  await properties(page).getByLabel("Border colour").fill("#e5e7eb");
  await properties(page)
    .getByRole("combobox", { name: "Space inside" })
    .selectOption({ label: "Custom…" });
  const padding = properties(page).getByRole("group", { name: "Space inside" });
  await padding.getByLabel("Same on all sides").uncheck();
  await padding.getByLabel("Top", { exact: true }).fill("40");
  await padding.getByLabel("Bottom", { exact: true }).fill("40");

  // The canvas draws the section as the email will.
  const box = body(page).getByTestId("section-box");
  await expect(box).toHaveCSS("background-image", `url("${image}")`);
  await expect(box).toHaveCSS("background-color", "rgb(31, 41, 55)");
  await expect(box).toHaveCSS("border-top-left-radius", "16px");
  await expect(box).toHaveCSS("border-top-width", "2px");
  await expect(box).toHaveCSS("padding-top", "40px");

  const filled = body(page).getByRole("list", { name: "Box (background image)", exact: true });
  await drag(page, paletteItem(page, "Text"), filled, "end");
  await expect(filled.getByRole("listitem")).toHaveCount(1);
  await expect(properties(page).getByRole("heading", { name: /^Text/ })).toBeVisible();
  await openMoreStyles(page);
  const typography = properties(page);
  // Sizes by name, or any size of its own.
  await typography.getByLabel("Text size", { exact: true }).selectOption({ label: "Custom…" });
  await typography.getByLabel("Custom text size").fill("34");
  await typography
    .getByLabel("Weight of the whole text", { exact: true })
    .selectOption({ label: "Bold" });
  await typography.getByLabel("Line spacing").selectOption({ label: "Custom…" });
  await typography.getByLabel("Custom line spacing").fill("42");
  await typography.getByLabel("Letter spacing").selectOption({ label: "Tight" });
  // A font picked by name; with none, the Brand's.
  await expect(typography.getByLabel("Font", { exact: true })).toHaveValue("");
  await expect(typography.getByLabel("Font", { exact: true }).locator("option:checked")).toHaveText(
    /^Brand font/,
  );
  await typography.getByLabel("Font", { exact: true }).selectOption({ label: "Georgia" });
  await openColour(properties(page), "Text colour");
  await properties(page).getByLabel("Text colour", { exact: true }).fill("#ffffff");
  await expect(filled.getByText("Write your text here.")).toHaveCSS("font-size", "34px");

  // Undo takes back the last of them, and redo puts it back.
  const toolbar = designer(page).getByRole("toolbar", { name: "Designer" });
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await showSentEmail(page);
  await expect(preview(page).getByText("Write your text here.")).toBeVisible();
  const html = await preview(page)
    .locator("html")
    .evaluate((root) => root.outerHTML);
  expect(html).toContain(`url('${image}') center top / contain no-repeat`);
  expect(html).toContain("background:#1f2937");
  expect(html).toContain("border-radius:16px");
  expect(html).toContain("border:2px solid #e5e7eb");
  expect(html).toMatch(/font-size:34px;font-weight:700;letter-spacing:-0\.5px;line-height:42px;/);

  await backToCanvas(page);
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect(filled.getByText("Write your text here.")).not.toHaveCSS(
    "color",
    "rgb(255, 255, 255)",
  );
  await toolbar.getByRole("button", { name: "Redo" }).click();
  await expect(filled.getByText("Write your text here.")).toHaveCSS("color", "rgb(255, 255, 255)");
});

test("from the keyboard, the palette adds after a block picked in a Section, columns too, and puts another box below it", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_box", type: "section", style: { backgroundColor: "#f5efe6" }, children: [] },
      { id: "el_end", type: "text" },
    ],
    { "el_end.text": "End" },
  );
  await signIn(page, person);
  await openTemplate(page);
  const said = designer(page)
    .getByRole("status")
    .filter({ hasText: /added\.$|can't go/ });

  // The empty Box's "+", from the keyboard: a Text in it.
  await body(page).getByRole("button", { name: "Add a block here, at position 1 in Box" }).focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("menu", { name: "Add a block here" })
    .getByRole("menuitem", { name: "Text", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Text added.");

  // A box holds columns (docs/adr/0091): with the new Text in it picked, they go into it, after
  // it.
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeFocused();
  await paletteItem(page, "Columns").focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Columns added.");
  await expect(
    body(page).getByRole("list", { name: "Box", exact: true }).locator(":scope > li[aria-label]"),
  ).toHaveCount(2);
  await expect(topLevel(page)).toHaveCount(2);

  // Email can't nest boxes: with a block in the box picked, a new box goes below the box, and
  // that's said. The palette's Box isn't greyed for it.
  await body(page).getByRole("button", { name: /^Text/ }).first().click();
  await expect(paletteItem(page, "Box")).toBeEnabled();
  await paletteItem(page, "Box").focus();
  await page.keyboard.press("Enter");
  await expect(designer(page).getByRole("status").filter({ hasText: "can't go" })).toHaveText(
    "A box can't go inside another box. The new Box block was added below Box instead.",
  );
  await expect(
    body(page)
      .getByRole("list", { name: "Box", exact: true })
      .first()
      .locator(":scope > li[aria-label]"),
  ).toHaveCount(2);
  await expect(topLevel(page)).toHaveCount(3);
});

test("a Box can't be dragged into columns or another Box, and dnd-kit says why", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_box", type: "section", children: [] },
      { id: "el_row", type: "columns", children: [[], []] },
      { id: "el_other", type: "section", children: [] },
    ],
    {},
  );
  await signIn(page, person);
  await openTemplate(page);
  // Said on screen, in the designer's status line (and read out by dnd-kit).
  const status = (text: string) =>
    designer(page).locator("p[role=status]").filter({ hasText: text });

  await drag(
    page,
    body(page).getByRole("button", { name: "Move Box" }).last(),
    body(page).getByRole("list", { name: "Column 1 of 2 columns" }),
    "end",
  );
  await expect(status("wasn't moved")).toContainText(
    "Box wasn't moved: A box can't go inside columns.",
  );
  await drag(
    page,
    body(page).getByRole("button", { name: "Move Box" }).last(),
    body(page).getByRole("list", { name: "Box", exact: true }).first(),
    "end",
  );
  await expect(status("wasn't moved")).toContainText(
    "Box wasn't moved: A box can't go inside another box.",
  );
  await expect(topLevel(page)).toHaveCount(3);
});

/** The Workspace's stored design for the Template. */
/** An Element Slot's own en-US text at the Workspace, as the API has it. */
async function enUsText(person: SeededPerson, slot: string): Promise<string | undefined> {
  const slots = (await (await api(person, "GET", `/v1/templates/${template}/slots`)).json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  return slots.locales["en-US"]?.[slot]?.value;
}

async function storedDesign(person: SeededPerson) {
  const response = await api(person, "GET", `/v1/templates/${template}/body-design`);
  return ((await response.json()) as { design: { elements: Record<string, unknown>[] } }).design;
}

/**
 * Opens the preview once the drafts are saved and runs `check` on its whole HTML until it
 * passes: the preview reloads as the last save lands, and may show the one before for a moment.
 */
async function checkPreview(page: Page, check: (html: string) => void): Promise<void> {
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await showSentEmail(page);
  await expect(async () => {
    const html = await preview(page)
      .locator("html")
      .evaluate((root) => root.outerHTML);
    check(html);
  }).toPass();
  await backToCanvas(page);
}

test("3 columns at 25/50/25, aligned to the middle, look so on the canvas and in the preview", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await paletteItem(page, "Columns").click();
  await expect(properties(page).getByRole("heading", { name: "2 columns" })).toBeVisible();
  await properties(page).getByLabel("Columns", { exact: true }).selectOption("3");
  await expect(properties(page).getByLabel("Widths", { exact: true })).toHaveValue("equal");
  await properties(page).getByLabel("Widths", { exact: true }).selectOption("25/50/25");
  await properties(page).getByLabel("Vertical alignment").selectOption({ label: "Middle" });
  await expect(
    properties(page).getByRole("heading", { name: "3 columns (25/50/25)" }),
  ).toBeVisible();

  // The canvas draws the columns at their widths, the middle one twice the others.
  const row = body(page).getByTestId("columns-row");
  await expect(row).toHaveCSS("align-items", "center");
  const widths = await row
    .locator(":scope > ol")
    .evaluateAll((lists) => lists.map((list) => (list as HTMLElement).offsetWidth));
  expect(widths).toHaveLength(3);
  expect(Math.round(widths[1]! / widths[0]!)).toBe(2);
  expect(Math.abs(widths[0]! - widths[2]!)).toBeLessThanOrEqual(1);

  // A custom split that doesn't add up says so and isn't stored.
  await properties(page).getByLabel("Widths", { exact: true }).selectOption("custom");
  await properties(page).getByLabel("Custom widths (%)", { exact: true }).fill("20/30/40");
  await expect(properties(page)).toContainText("They add up to 90%: make it 100%");
  await properties(page).getByLabel("Custom widths (%)", { exact: true }).fill("25/50/25");

  await checkPreview(page, (html) => {
    expect(html).toContain(".mj-column-per-50 { width:50% !important; max-width: 50%; }");
    expect(html).toMatch(
      /mj-column-per-25 mj-outlook-group-fix" style="[^"]*vertical-align:middle;/,
    );
  });
  const design = await storedDesign(person);
  expect(design.elements[1]).toMatchObject({
    type: "columns",
    widths: [25, 50, 25],
    style: { verticalAlign: "middle" },
  });
  expect(design.elements[1]!.children).toHaveLength(3);
});

test("an outline button: transparent with a border, full width and a pill, on the canvas and in the preview", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await paletteItem(page, "Button").click();
  await properties(page)
    .getByLabel("Link", { exact: true })
    .fill("https://stayline.example/manage");
  await properties(page).getByLabel("Button label", { exact: true }).fill("Manage booking");
  // The Brand has no colour of its own yet, so the button asks for one (#73): this one's own.
  await properties(page)
    .getByRole("region", { name: "Choose your Primary colour" })
    .getByRole("button", { name: "Pick a colour for this button only" })
    .click();
  await openColour(properties(page), "Button colour");
  await properties(page).getByLabel("Button colour").fill("transparent");
  await openColour(properties(page), "Label colour");
  await properties(page).getByLabel("Label colour").fill("#0a7d5c");
  await openMoreStyles(page);
  const corners = properties(page).getByRole("group", { name: "Corners and border" });
  await corners.getByLabel("Border", { exact: true }).selectOption({ label: "Medium" });
  await openColour(corners, "Border colour");
  await corners.getByLabel("Border colour").fill("#0a7d5c");
  await corners.getByLabel("Corners", { exact: true }).selectOption({ label: "Pill" });
  await properties(page).getByLabel("Width", { exact: true }).selectOption({ label: "Full width" });
  const label = properties(page).getByRole("group", { name: "Label" });
  await label.getByLabel("Text size").selectOption({ label: "Large" });
  await label.getByLabel("Weight", { exact: true }).selectOption({ label: "Semibold" });
  await label.getByRole("combobox", { name: "Space inside" }).selectOption({ label: "Custom…" });
  const inner = label.getByRole("group", { name: "Space inside" });
  for (const [side, pixels] of [
    ["Top", "14"],
    ["Right", "24"],
    ["Bottom", "14"],
    ["Left", "24"],
  ] as const) {
    await inner.getByLabel(side, { exact: true }).fill(pixels);
  }
  // A colour with transparency is a colour too.
  await openColour(properties(page), "Background colour");
  await properties(page).getByLabel("Background colour", { exact: true }).fill("#0a7d5c1a");
  await expect(
    properties(page).getByLabel("Background colour", { exact: true }),
  ).not.toHaveAttribute("aria-invalid", "true");

  const face = body(page).getByTestId("button-face");
  await expect(face).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(face).toHaveCSS("border-top-width", "2px");
  await expect(face).toHaveCSS("border-top-color", "rgb(10, 125, 92)");
  await expect(face).toHaveCSS("display", "block");
  await expect(face).toHaveCSS("font-weight", "600");

  await checkPreview(page, (html) => {
    expect(html).toContain("Manage booking");
    expect(html).toContain("border:2px solid #0a7d5c;border-radius:100px;");
    expect(html).toContain("background:transparent;color:#0a7d5c;");
    expect(html).toContain("border-collapse:separate;width:100%;");
    expect(html).toContain("background:rgba(10,125,92,0.102)");
  });
});

test("a Social row of 3 networks: links, a network changed, icons added, moved and removed, undone", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await paletteItem(page, "Social").click();
  await expect(properties(page).getByRole("heading", { name: "Social (3 icons)" })).toBeVisible();
  const icons = body(page).getByTestId("social-icon");
  await expect(icons).toHaveCount(3);

  const first = properties(page).getByRole("group", { name: "Icon 1 of 3: Facebook" });
  await first.getByLabel("Link", { exact: true }).fill("https://facebook.com/stayline");
  const third = properties(page).getByRole("group", { name: "Icon 3 of 3: X" });
  await third.getByLabel("Icon 3", { exact: true }).selectOption({ label: "YouTube" });
  await properties(page)
    .getByRole("group", { name: "Icon 3 of 3: YouTube" })
    .getByLabel("Link", { exact: true })
    .fill("https://youtube.com/@stayline");
  await properties(page).getByLabel("Icon size").selectOption({ label: "Custom…" });
  await properties(page).getByLabel("Custom icon size").fill("32");
  await expect(icons.first()).toHaveCSS("width", "32px");

  // Moved left from the keyboard, the YouTube icon is second.
  await properties(page)
    .getByRole("group", { name: "Icon 3 of 3: YouTube" })
    .getByRole("button", { name: "Move left" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(properties(page).getByRole("group", { name: "Icon 2 of 3: YouTube" })).toBeVisible();
  await properties(page).getByRole("button", { name: "Add icon" }).click();
  await expect(properties(page).getByRole("heading", { name: "Social (4 icons)" })).toBeVisible();
  await properties(page)
    .getByRole("button", { name: /^Remove .* icon 4$/ })
    .click();
  await expect(properties(page).getByRole("heading", { name: "Social (3 icons)" })).toBeVisible();
  const toolbar = designer(page).getByRole("toolbar", { name: "Designer" });
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect(icons).toHaveCount(4);
  await toolbar.getByRole("button", { name: "Redo" }).click();
  await expect(icons).toHaveCount(3);

  await checkPreview(page, (html) => {
    expect(html).toMatch(/href="https:\/\/facebook\.com\/stayline"[^>]*>\s*<img\s+alt="Facebook"/);
    expect(html).toMatch(/href="https:\/\/youtube\.com\/@stayline"[^>]*>\s*<img\s+alt="YouTube"/);
    expect(html).toMatch(/<img\s+alt="Instagram"[^>]*width="32"/);
    // The icon added and removed again isn't there.
    expect(html.match(/<img\s+alt="/g)).toHaveLength(3);
  });
  const design = await storedDesign(person);
  expect(design.elements[1]).toMatchObject({
    type: "social",
    items: [
      { network: "facebook", href: "https://facebook.com/stayline" },
      { network: "youtube", href: "https://youtube.com/@stayline" },
      { network: "instagram" },
    ],
    style: { iconSize: 32 },
  });
});

test("a Repeat over a list shows its Text once on the canvas, and once per sample item in the preview", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  const said = designer(page)
    .getByRole("status")
    .filter({ hasText: /added\.$|can't go/ });

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await openAdvancedPalette(page);
  await paletteItem(page, "Repeat for each…").click();
  await expect(
    properties(page).getByRole("heading", { name: "Repeat: for each item in nights" }),
  ).toBeVisible();
  await expect(properties(page).getByLabel("List")).toHaveValue("nights");
  await expect(
    body(page).getByRole("button", { name: "Repeat: for each item in nights", exact: true }),
  ).toHaveText("For each item in nights");

  // From the keyboard: the empty repeat's "+", then a Text from its menu.
  await body(page)
    .getByRole("button", { name: "Add a block here, at position 1 in For each item in nights" })
    .focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("menu", { name: "Add a block here" })
    .getByRole("menuitem", { name: "Text", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(said).toHaveText("Text added.");

  // Inside, the picker offers the item's fields.
  const text = designer(page).getByLabel("Text", { exact: true });
  await text.fill("Night: ");
  await designer(page).getByRole("button", { name: "Insert a field" }).click();
  await designer(page).getByRole("menuitem", { name: "Insert Item name" }).click();
  await expect(text).toHaveText("Night: [Item name]");
  const repeat = body(page).getByRole("list", { name: "For each item in nights", exact: true });
  await expect(repeat.getByRole("listitem")).toHaveCount(1);
  await expect(repeat).toContainText("Night: [Item name]");

  await checkPreview(page, (html) => {
    expect(html).toContain("Night: Friday");
    expect(html).toContain("Night: Saturday");
  });
  const design = await storedDesign(person);
  expect(design.elements[1]).toMatchObject({ type: "repeat", variable: "nights" });

  // Its limit and the item's name are its own; the name shows in the body.
  await body(page)
    .getByRole("button", { name: "Repeat: for each item in nights", exact: true })
    .click();
  await properties(page).getByLabel("Name for each item").fill("night");
  await expect(
    body(page).getByRole("button", { name: "Repeat: for each night in nights", exact: true }),
  ).toBeVisible();
  await properties(page).getByLabel("Show at most").fill("1");
  await expect(properties(page).getByLabel("Show at most")).not.toHaveAttribute(
    "aria-invalid",
    "true",
  );
});

test("the new Elements fit the designer without scrolling sideways at 390, 820 and 1280 px", async ({
  page,
}) => {
  const person = await seedStayline();
  const networks = [
    "facebook",
    "instagram",
    "x",
    "youtube",
    "tiktok",
    "linkedin",
    "pinterest",
    "threads",
  ];
  await seedDesign(
    person,
    [
      {
        id: "el_row",
        type: "columns",
        widths: [10, 20, 30, 40],
        keepSideBySide: true,
        style: { verticalAlign: "bottom" },
        children: [[{ id: "el_a", type: "text" }], [], [], [{ id: "el_b", type: "text" }]],
      },
      {
        id: "el_icons",
        type: "social",
        items: networks.map((network) => ({
          network,
          href: `https://${network}.example/stayline`,
        })),
        style: { iconSize: 64, iconPadding: 12 },
      },
      {
        id: "el_each",
        type: "repeat",
        variable: "nights",
        children: [
          {
            id: "el_cta",
            type: "button",
            url: "https://stayline.example/{{ item.name }}",
            style: { fullWidth: true, borderWidth: 2, buttonColor: "transparent" },
          },
        ],
      },
      { id: "el_rule", type: "divider", style: { lineStyle: "dotted", thickness: 4 } },
    ],
    {
      "el_a.text": "A long word: Supercalifragilisticexpialidocious",
      "el_b.text": "Right",
      "el_cta.label": "Book {{ item.name }}",
    },
  );
  await signIn(page, person);
  await openTemplate(page);

  for (const width of [1280, 820, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    const icons = body(page).getByRole("button", { name: "Social (8 icons)", exact: true });
    await icons.click();
    // On a phone a block with no words of its own is only selected: its look is arranged on a
    // wider screen, so no Properties open over the email.
    if (width >= 640) {
      await expect(
        properties(page).getByRole("heading", { name: "Social (8 icons)" }),
      ).toBeVisible();
    } else await expect(icons).toHaveAttribute("aria-pressed", "true");
    const scrolls = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrolls, `at ${width} px`).toBeLessThanOrEqual(width);
  }
});

test("the palette won't add a 201st Element, and says why", async ({ page }) => {
  const person = await seedStayline();
  const elements = Array.from({ length: 200 }, (_, i) => ({ id: `el_t${i}`, type: "divider" }));
  await seedDesign(person, elements, {});
  await signIn(page, person);
  await openTemplate(page);
  await expect(topLevel(page)).toHaveCount(200);

  await paletteItem(page, "Spacer").click();

  await expect(
    designer(page)
      .getByRole("status")
      .filter({ hasText: /A new|Added after/ }),
  ).toHaveText(
    "A new Spacer block wasn't added: An email holds at most 200 blocks, and this one is full.",
  );
  await expect(topLevel(page)).toHaveCount(200);
});

test("an edit marks the page unsaved at once, so Publish never goes while it's on its way", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  const status = page.getByRole("banner").getByText(/^(Saved|Saving…|Not saved)$/);
  await expect(status).toHaveText("Saved");

  // What the header says straight after the click's own work, before anything else runs.
  const right = await paletteItem(page, "Divider").evaluate(
    (button) =>
      new Promise<string>((done) => {
        (button as HTMLButtonElement).click();
        setTimeout(() => {
          const banner = document.querySelector("header");
          done(/Saving…|Saved|Not saved/.exec(banner?.textContent ?? "")?.[0] ?? "");
        }, 0);
      }),
  );

  expect(right).toBe("Saving…");
  await expect(status).toHaveText("Saved");
});

test("a design save the API refuses for good says why, isn't retried, and the next edit tries again", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  await expect(topLevel(page)).toHaveCount(1);

  // Another tab replaces the design meanwhile.
  await api(person, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements: [{ id: "el_other", type: "divider" }] },
  });
  let puts = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith(`/templates/${template}/body-design`))
      puts++;
  });
  await paletteItem(page, "Spacer").click();

  const problem = page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ });
  await expect(problem).toContainText("changed since it was read");
  await expect(problem).toContainText("your next change will");
  await expect(problem.getByRole("button", { name: "Retry now" })).toHaveCount(0);
  await expect(publishButton(page)).toBeDisabled();
  // Retries would come after 2 and 4 seconds.
  await page.waitForTimeout(4500);
  expect(puts).toBe(1);
  // The other tab's design is still there.
  const stored = (await (
    await api(person, "GET", `/v1/templates/${template}/body-design`)
  ).json()) as { design: { elements: { id: string }[] } };
  expect(stored.design.elements.map((element) => element.id)).toEqual(["el_other"]);
});

test("Ctrl+Z undoes by the key's place, so it works on a Cyrillic layout too", async ({ page }) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  await paletteItem(page, "Divider").click();
  await expect(topLevel(page)).toHaveCount(2);

  // A Ukrainian layout types "я" on the Z key.
  await body(page)
    .getByRole("button", { name: 'Text "Hi"', exact: true })
    .evaluate((element) =>
      element.dispatchEvent(
        new KeyboardEvent("keydown", { key: "я", code: "KeyZ", ctrlKey: true, bubbles: true }),
      ),
    );

  await expect(topLevel(page)).toHaveCount(1);
});

test("a condition compares with a number or true or false as that, and never holds a quote", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      {
        id: "el_if",
        type: "conditional",
        condition: { variable: "discount", equals: "SAVE10" },
        children: [],
      },
    ],
    {},
  );
  await signIn(page, person);
  await openTemplate(page);
  const storedCondition = async () =>
    (
      (await (await api(person, "GET", `/v1/templates/${template}/body-design`)).json()) as {
        design: { elements: { condition: unknown }[] };
      }
    ).design.elements[0]!.condition;

  await body(page)
    .getByRole("button", { name: /^Conditional block: / })
    .click();
  await properties(page).getByLabel("Value").fill('SAVE"10\\');
  await expect(properties(page).getByLabel("Value")).toHaveValue("SAVE10");

  await properties(page).getByLabel("Compare as").selectOption({ label: "a number" });
  await properties(page).getByLabel("Value").fill("3");
  await expect.poll(storedCondition).toEqual({ variable: "discount", equals: 3 });

  await properties(page).getByLabel("Compare as").selectOption({ label: "true or false" });
  await properties(page).getByLabel("Value").selectOption("false");
  await expect.poll(storedCondition).toEqual({ variable: "discount", equals: false });
});

test("Insert puts the variable at the end of the Element's text when no field was used yet", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi " });
  await signIn(page, person);
  await openTemplate(page);

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await designer(page).getByRole("button", { name: "Insert a field" }).click();
  await designer(page).getByRole("menuitem", { name: "Insert Guest first name" }).click();

  await expect(designer(page).getByLabel("Text", { exact: true })).toHaveText("Hi Ada");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  expect(await enUsText(person, "el_hi.text")).toBe("Hi {{ guest.firstName }}");
});

test("a Template without a design opens with one, which is no change until the first edit stores it", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  await publish(page);
  const header = page.getByRole("banner");
  await expect(header).not.toContainText(WAITING);
  await openTemplate(page);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes(`/templates/${template}/`)) {
      writes.push(request.url());
    }
  });

  await expect(designer(page)).toBeVisible();
  await expect(topLevel(page)).toHaveCount(3);
  await expect(body(page)).toContainText("Classic body for Ada");
  // Only shown: nothing written, nothing to publish.
  await expect(header).not.toContainText(WAITING);
  expect(writes).toEqual([]);
  expect(
    (
      (await (await api(person, "GET", `/v1/templates/${template}/body-design`)).json()) as {
        design: unknown;
      }
    ).design,
  ).toBeNull();

  // The first edit stores the design and its text.
  await drag(page, paletteItem(page, "Divider"), body(page), "end");
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await expect(header).toContainText(WAITING);
  const stored = (await (
    await api(person, "GET", `/v1/templates/${template}/body-design`)
  ).json()) as { design: { elements: { type: string }[] } };
  expect(stored.design.elements.map((element) => element.type)).toEqual([
    "logo",
    "text",
    "text",
    "divider",
  ]);
  await page.reload();
  await expect(topLevel(page)).toHaveCount(4);
  await expect(body(page)).toContainText("Classic body for Ada");
});

test("when the Template's body can't be read, the page says so and tries again", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  await page.route(isDesignPath, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "internal", message: "Down for a moment" } }),
        })
      : route.continue(),
  );
  await openTemplate(page);

  const problem = page.getByRole("alert").filter({ hasText: "Couldn't load" });
  await expect(problem).toContainText("Down for a moment");
  await page.unroute(isDesignPath);
  await problem.getByRole("button", { name: "Try again" }).click();
  await expect(designer(page)).toBeVisible();
});

test("an unsaved edit kept from before isn't put back onto a design changed since, said until the next save lands", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hi" });
  await signIn(page, person);
  await openTemplate(page);
  await expect(topLevel(page)).toHaveCount(1);
  await page.route(isDesignPath, (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await paletteItem(page, "Divider").click();
  await expect(
    page.getByRole("alert").filter({ hasText: /Not saved|Couldn't save/ }),
  ).toBeVisible();

  // Away from the page, someone else replaces the design.
  await goTo(page, "Theme");
  await api(person, "PUT", `/v1/templates/${template}/body-design`, {
    design: { version: 1, elements: [{ id: "el_other", type: "spacer", height: 40 }] },
  });
  await openTemplate(page);

  const dropped = designer(page)
    .getByRole("status")
    .filter({ hasText: "Couldn't apply your last change; your email is saved as shown." });
  await expect(dropped).toBeVisible();
  await expect.poll(async () => topLevel(page).count()).toBe(1);
  await expect(topLevel(page)).toHaveAttribute("aria-label", "Spacer");
  await page.unroute(isDesignPath);
  // The next save that lands takes it away.
  await paletteItem(page, "Divider").click();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  await expect(dropped).toHaveCount(0);
});

/** The rich editor of the selected text Element, its toolbar, and its HTML view's toggle. */
function richText(page: Page) {
  return {
    editor: designer(page).getByRole("textbox", { name: "Text", exact: true }),
    toolbar: designer(page).getByRole("toolbar", { name: "Text formatting" }),
    html: designer(page).getByRole("button", { name: "HTML", exact: true }),
  };
}

/** A 1 × 1 PNG, for the images the canvas loads. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("a text Element is edited in place on the canvas: triple-click a paragraph, Bold, and it's <strong>", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], {
    "el_hi.text": "<p>Welcome to the hotel</p>",
  });
  await signIn(page, person);
  await openTemplate(page);
  await body(page)
    .getByRole("button", { name: 'Text "Welcome to the hotel"', exact: true })
    .click();
  const editor = body(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(editor).toBeFocused();
  // The side panel keeps only how it looks.
  await expect(properties(page).getByRole("textbox", { name: "Text", exact: true })).toHaveCount(0);
  // Nothing selected yet: the formatting bar is all there, nothing folded.
  const bar = body(page).getByRole("toolbar", { name: "Text formatting" });
  await expect(bar.getByRole("button", { name: "Italic" })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Bulleted list" })).toBeVisible();

  await editor.getByText("Welcome to the hotel").click({ clickCount: 3 });
  await bar.getByRole("button", { name: "Bold" }).click();
  await expect(editor.locator("strong")).toHaveText("Welcome to the hotel");
  await expect
    .poll(async () => {
      const slots = (await (
        await api(person, "GET", `/v1/templates/${template}/slots`)
      ).json()) as {
        locales: Record<string, Record<string, { value: string }>>;
      };
      return slots.locales["en-US"]?.["el_hi.text"]?.value;
    })
    .toBe("<p><strong>Welcome to the hotel</strong></p>");
  // Typing goes in place too.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("!");
  await expect(editor).toContainText("Welcome to the hotel!");
});

test("on the canvas, a click past the end of a line that ends in a chip types after the chip, as End does", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], {
    "el_hi.text": "<p>Check in, {{ guest.firstName }}</p>",
  });
  await signIn(page, person);
  await openTemplate(page);
  // Not selected yet: the click that opens it puts the cursor there, past the chip.
  const block = body(page).getByRole("button", { name: /^Text "Check in/ });
  const shownChip = (await block.locator(".liquid-chip").boundingBox())!;
  await page.mouse.click(shownChip.x + shownChip.width + 60, shownChip.y + shownChip.height / 2);
  const { editor } = richText(page);
  await expect(editor).toBeFocused();
  await page.keyboard.type("!");
  await expect(editor).toHaveText("Check in, Ada!");

  // Already open: a click past the end of the line, then End from the start of it.
  await page.keyboard.press("Backspace");
  const chip = (await editor.locator(".liquid-chip").boundingBox())!;
  await page.mouse.click(chip.x + chip.width + 80, chip.y + chip.height / 2);
  await page.keyboard.type("?");
  await expect(editor).toHaveText("Check in, Ada?");
  await page.keyboard.press("Backspace");
  await editor.getByText("Check in").click();
  await page.keyboard.press("End");
  await page.keyboard.type("#");
  await expect(editor).toHaveText("Check in, Ada#");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await expect
    .poll(() => enUsText(person, "el_hi.text"))
    .toBe("<p>Check in, {{ guest.firstName }}#</p>");
});

test("a text changed on the canvas in English leaves its French as stored, and the canvas says nothing of it", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "<p>Hello</p>" });
  await api(person, "PUT", `/v1/templates/${template}/slots/el_hi.text/fr`, {
    value: "<p>Bonjour</p>",
  });
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const { editor } = richText(page);
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" and welcome");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  // The email has French, so its languages are offered (docs/adr/0119); the canvas, in English,
  // marks nothing and has no note about the other language.
  await expect(designer(page).getByRole("button", { name: "Language: English" })).toBeVisible();
  await expect(body(page)).not.toContainText(/French|English|old text/);
  const slots = (await (await api(person, "GET", `/v1/templates/${template}/slots`)).json()) as {
    locales: Record<string, Record<string, { value: string }>>;
  };
  expect(slots.locales["en-US"]?.["el_hi.text"]?.value).toBe("<p>Hello and welcome</p>");
  expect(slots.locales.fr?.["el_hi.text"]?.value).toBe("<p>Bonjour</p>");
});

test("a triple-click on canvas text that isn't selected yet selects its paragraph", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], {
    "el_hi.text": "<p>Welcome to the hotel</p><p>See you soon</p>",
  });
  await signIn(page, person);
  await openTemplate(page);
  await body(page)
    .getByRole("button", { name: /^Text "Welcome to the hotel/ })
    .getByText("See you soon")
    .click({ clickCount: 3 });
  const { editor } = richText(page);
  await expect(editor).toBeFocused();
  await page.keyboard.type("Goodbye");
  await expect(editor).toHaveText("Welcome to the hotelGoodbye");
  await expect(editor.locator("p")).toHaveText(["Welcome to the hotel", "Goodbye"]);
});

test("the canvas text's formatting bar sits just above it, over the block above, and stays as words are selected and unselected", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_pic", type: "image", src: "https://cdn.stayline.example/hotel.png" },
      { id: "el_hi", type: "text" },
    ],
    { "el_hi.text": "<p>Welcome to the hotel</p>" },
  );
  await signIn(page, person);
  await openTemplate(page);
  await body(page)
    .getByRole("button", { name: 'Text "Welcome to the hotel"', exact: true })
    .click();
  const { editor } = richText(page);
  await expect(editor).toBeFocused();
  const bar = body(page).getByTestId("format-bar");
  await expect(bar).toBeVisible();
  const word = (await editor.locator("p").boundingBox())!;
  const picture = (await body(page).locator('li[data-element="el_pic"]').boundingBox())!;
  const box = (await bar.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(word.y);
  expect(box.y).toBeLessThan(picture.y + picture.height);
  // Selecting words, and leaving them unselected, moves nothing.
  await editor.getByText("Welcome to the hotel").dblclick();
  expect(await bar.boundingBox()).toEqual(box);
  await page.keyboard.press("End");
  await expect(bar).toBeVisible();
  expect(await bar.boundingBox()).toEqual(box);
});

for (const width of [1280, 390]) {
  test(`a text taller than the window keeps its formatting bar on screen, just under the page's header (${String(width)}px wide)`, async ({
    page,
  }) => {
    const person = await seedStayline();
    const paragraphs = Array.from(
      { length: 60 },
      (_, line) => `<p>Line ${String(line + 1)} of a very long letter to our guests.</p>`,
    );
    await seedDesign(
      person,
      [
        { id: "el_hi", type: "text" },
        { id: "el_long", type: "text" },
      ],
      { "el_hi.text": "<p>Hello</p>", "el_long.text": paragraphs.join("") },
    );
    await signIn(page, person);
    await openTemplate(page);
    await page.setViewportSize({ width, height: 700 });
    const block = body(page).getByRole("button", { name: /^Text "Line 1 of/ });
    await block.scrollIntoViewIfNeeded();
    const line = body(page).getByText("Line 3 of a very long letter");
    const { editor } = richText(page);
    await expect(async () => {
      await line.scrollIntoViewIfNeeded();
      await mouseClick(page, line);
      await expect(editor).toBeFocused({ timeout: 1000 });
    }).toPass();
    const bar = body(page).getByTestId("format-bar");
    await expect(bar).toBeVisible();

    /** Where the bar, the block and the page's header are, and what's on top at the bar's middle. */
    const measure = () =>
      page.evaluate(() => {
        const node = document.querySelector<HTMLElement>('[data-testid="format-bar"]')!;
        const at = node.getBoundingClientRect();
        const text = node.parentElement!.getBoundingClientRect();
        // The page's header, and the Blocks across the canvas's top that stay under it
        // (docs/adr/0097): what's over the canvas.
        const headerEdge = document.querySelector("header")!.getBoundingClientRect().bottom;
        const blocks = document.querySelector("section.palette:not([data-side])");
        const header = {
          bottom: Math.max(headerEdge, blocks?.getBoundingClientRect().bottom ?? 0),
        };
        const onTop = document.elementFromPoint(at.left + 12, at.top + at.height / 2);
        return {
          side: node.dataset.side,
          top: at.top,
          bottom: at.bottom,
          left: at.left,
          right: at.right,
          textTop: text.top,
          textBottom: text.bottom,
          headerBottom: header.bottom,
          uncovered: onTop !== null && node.contains(onTop),
          window: { width: window.innerWidth, height: window.innerHeight },
        };
      });

    // Scrolled with the wheel, a little at a time, until the text's end is at the fold: all the
    // way, the bar is on screen, under the header, never over it, and never flickers to a side
    // and back.
    const sides: string[] = [];
    for (let step = 0; step < 60; step++) {
      await page.mouse.wheel(0, 40);
      await page.waitForTimeout(30);
      const now = await measure();
      if (now.textBottom <= now.headerBottom) break;
      if (sides.at(-1) !== now.side) sides.push(now.side!);
      expect(now.top).toBeGreaterThanOrEqual(now.headerBottom);
      expect(now.bottom).toBeLessThanOrEqual(now.window.height);
      expect(now.left).toBeGreaterThanOrEqual(0);
      expect(now.right).toBeLessThanOrEqual(now.window.width);
      expect(now.uncovered).toBe(true);
      if (now.textTop < now.headerBottom && now.textBottom > now.window.height) {
        // Top above the header, end below the fold: stuck just under the header.
        expect(now.side).toBe("over");
        expect(now.top - now.headerBottom).toBeLessThan(80);
      }
    }
    expect(sides).toContain("over");
    // Each side at most once on the way down: no ping-pong.
    expect(new Set(sides).size).toBe(sides.length);
    // Still the text's own bar: Bold works from there.
    await expect(editor).toBeFocused();
  });
}

test("rich text: bold from the keyboard, a link with Ctrl+K, a list from the toolbar and a variable chip, stored as HTML and in the preview", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_note", type: "text" }], { "el_note.text": "Hello" });
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const { editor, toolbar } = richText(page);
  await expect(editor).toHaveText("Hello");

  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Pool opens ");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(toolbar.getByRole("button", { name: "Bold" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.type("Monday");
  await page.keyboard.press("ControlOrMeta+b");
  await expect(toolbar.getByRole("button", { name: "Bold" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await page.keyboard.type(". See the schedule");
  for (let i = 0; i < "the schedule".length; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+k");
  const link = designer(page).getByRole("group", { name: "Link" });
  // A web address, an email address, a phone number or a variable: never something that runs.
  await link.getByLabel("Link to").fill("javascript:alert(1)");
  await link.getByLabel("Link to").press("Enter");
  await expect(link).toContainText("This can't be used as a link.");
  await link.getByLabel("Link to").fill("https://stayline.example/pool");
  await link.getByLabel("Link to").press("Enter");
  await expect(link).toHaveCount(0);
  await expect(editor.getByRole("link", { name: "the schedule" })).toHaveAttribute(
    "href",
    "https://stayline.example/pool",
  );

  // A list from the toolbar, its buttons named and pressed, then a line break and a variable.
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await toolbar.getByRole("button", { name: "Bulleted list" }).click();
  await expect(toolbar.getByRole("button", { name: "Bulleted list" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.type("Towels at the desk");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ask for ");
  await designer(page).getByRole("button", { name: "Insert a field" }).click();
  await designer(page).getByRole("menuitem", { name: "Insert Guest first name" }).click();
  await expect(editor.locator(".liquid-chip")).toHaveText("Ada");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("at the pool 🏊");

  const stored =
    '<p>Pool opens <strong>Monday</strong>. See <a href="https://stayline.example/pool">the schedule</a></p><ul><li>Towels at the desk</li><li>Ask for {{ guest.firstName }}<br>at the pool 🏊</li></ul>';
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await expect.poll(() => enUsText(person, "el_note.text")).toBe(stored);

  // The canvas reads like the email: the bold word, the link (not followed), the list, the chip.
  // Escape leaves the text: the canvas shows it as the email does.
  await page.keyboard.press("Escape");
  const shown = body(page).getByTestId("email-text");
  await expect(shown.locator("strong")).toHaveText("Monday");
  await expect(shown.locator("strong")).toHaveCSS("font-weight", "700");
  await expect(shown.locator(".email-link")).toHaveText("the schedule");
  await expect(shown.locator("a")).toHaveCount(0);
  await expect(shown.locator("li")).toHaveCount(2);
  await expect(shown.locator(".liquid-chip")).toHaveText("Ada");

  await checkPreview(page, (html) => {
    expect(html).toContain("Pool opens <strong>Monday</strong>");
    expect(html).toContain('<a href="https://stayline.example/pool">the schedule</a>');
    expect(html).toContain("<li>Ask for Ada<br>at the pool 🏊</li>");
  });
});

test("typing in the rich editor is one step to undo, as in a text field, and redo puts it back", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "<p>Hello</p>" });
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const { editor } = richText(page);
  await editor.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and welcome");
  await expect(richText(page).editor).toHaveText("Hello and welcome");

  const toolbar = designer(page).getByRole("toolbar", { name: "Designer" });
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await expect(richText(page).editor).toHaveText("Hello");
  await expect(richText(page).editor).toHaveText("Hello");
  await expect(toolbar.getByRole("button", { name: "Undo" })).toBeDisabled();
  await toolbar.getByRole("button", { name: "Redo" }).click();
  await expect(richText(page).editor).toHaveText("Hello and welcome");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await expect.poll(() => enUsText(person, "el_hi.text")).toBe("<p>Hello and welcome</p>");
});

test("pasting from Google Docs or Word keeps bold, italic and emoji, and drops their styles, fonts and scripts", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "Hello" });
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const { editor } = richText(page);
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");

  const pasted =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-4f1"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#ff0000;background-color:#ffff00;font-weight:700;">Pool</span><span style="font-size:11pt;font-family:Arial,sans-serif;"> opens </span><span style="font-style:italic;font-family:\'Comic Sans MS\';">Monday</span><span> 🎉</span></p></b>' +
    "<p class=MsoNormal style='margin:0cm;font-size:14pt;mso-bidi-font-family:Calibri'>Towels at the desk<o:p></o:p><script>window.pasted = true</script></p>";
  await editor.evaluate((node, html) => {
    const data = new DataTransfer();
    data.setData("text/html", html);
    data.setData("text/plain", "Pool opens Monday 🎉\nTowels at the desk");
    node.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, pasted);

  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await expect
    .poll(() => enUsText(person, "el_hi.text"))
    .toBe("<p><strong>Pool</strong> opens <em>Monday</em> 🎉</p><p>Towels at the desk</p>");
  expect(await page.evaluate(() => (window as { pasted?: boolean }).pasted)).toBeUndefined();
});

test("a text with an image and Liquid tags opens as HTML and says why; switching views without an edit changes nothing", async ({
  page,
}) => {
  const person = await seedStayline();
  const icons =
    '<p><img src="https://cdn.stayline.example/icons/phone.png" alt="" width="16" style="vertical-align:middle"> Call us {% if guest.firstName %}, {{ guest.firstName }}{% endif %}</p>\n<p>Desk: <a href="tel:+15550100">555 0100</a></p>';
  const plain =
    '<p>Hi <b>there</b>, <a href="{{ bookingUrl }}" target="_blank">your booking</a> for {{ guest.firstName | default: "you & yours" }}</p>\n<ol>\n  <li>Bring ID</li>\n</ol>';
  await seedDesign(
    person,
    [
      { id: "el_contact", type: "text" },
      { id: "el_plain", type: "text" },
    ],
    { "el_contact.text": icons, "el_plain.text": plain },
  );
  await page.route("https://cdn.stayline.example/**", (route) =>
    route.fulfill({ body: PIXEL, contentType: "image/png" }),
  );
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/slots/")) writes.push(request.url());
  });
  await signIn(page, person);
  await openTemplate(page);
  // The HTML view is a developer detail.
  await showDeveloperDetails(page);

  // The canvas shows the icon, the tags as markers and the variable as a chip.
  const contact = topLevel(page).nth(0).getByTestId("email-text");
  await expect(contact.locator("img")).toHaveAttribute(
    "src",
    "https://cdn.stayline.example/icons/phone.png",
  );
  await expect(contact.locator(".liquid-tag").first()).toHaveText("{% if guest.firstName %}");
  await expect(contact.locator(".liquid-chip")).toHaveText("Ada");

  await topLevel(page)
    .nth(0)
    .getByRole("button", { name: /^Text "/ })
    .first()
    .click();
  const { html } = richText(page);
  await expect(html).toHaveAttribute("aria-pressed", "true");
  const source = designer(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(source).toHaveValue(icons);
  await expect(designer(page)).toContainText("Liquid tags like {% if %}");
  // Rich text can't keep it: it stays as HTML, and says so.
  await html.click();
  await expect(
    designer(page).getByRole("status").filter({ hasText: "Still in HTML" }),
  ).toBeVisible();
  await expect(source).toHaveValue(icons);

  // A value the rich editor can keep opens there, and its HTML is the stored string, unchanged.
  await topLevel(page)
    .nth(1)
    .getByRole("button", { name: /^Text "/ })
    .first()
    .click();
  await expect(richText(page).html).toHaveAttribute("aria-pressed", "false");
  await expect(richText(page).editor.locator("strong")).toHaveText("there");
  // A field through a filter is a chip for its field, its Liquid kept as written (ADR 0111).
  const chip = richText(page).editor.locator(".liquid-chip");
  await expect(chip).toHaveText("Ada");
  await expect(chip).toHaveAttribute(
    "title",
    "Guest first name, or another value when empty: example Ada",
  );
  await expect(chip).toHaveAttribute(
    "data-liquid",
    '{{ guest.firstName | default: "you & yours" }}',
  );
  await richText(page).html.click();
  await expect(designer(page).getByRole("textbox", { name: "Text", exact: true })).toHaveValue(
    plain,
  );
  await richText(page).html.click();
  await expect(richText(page).html).toHaveAttribute("aria-pressed", "false");

  await page.waitForTimeout(1500);
  expect(writes).toEqual([]);
  expect(await enUsText(person, "el_contact.text")).toBe(icons);
  expect(await enUsText(person, "el_plain.text")).toBe(plain);

  // An edit in the rich editor keeps every Liquid output as written, in the form the editor
  // writes (docs/adr/0098): a target, which shows nothing in an email, goes.
  await richText(page).editor.getByText("Bring ID").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" and a towel");
  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  await expect
    .poll(() => enUsText(person, "el_plain.text"))
    .toBe(
      '<p>Hi <strong>there</strong>, <a href="{{ bookingUrl }}">your booking</a> for {{ guest.firstName | default: "you & yours" }}</p><ol><li>Bring ID and a towel</li></ol>',
    );
});

test("the canvas shows formatted text, real images, and the Layout's body section colour, corners and padding", async ({
  page,
}) => {
  const person = await seedStayline();
  await api(person, "PUT", "/v1/layout", {
    mjml: '<mjml><mj-body background-color="#e8e1d8"><mj-section background-color="#f5eee6" border-radius="12px" padding="24px 32px"><mj-column><mj-text>{{ slot.body }}</mj-text></mj-column></mj-section></mj-body></mjml>',
  });
  await seedDesign(
    person,
    [
      { id: "el_t", type: "text", style: { align: "center" } },
      {
        id: "el_pool",
        type: "image",
        src: "https://cdn.stayline.example/pool.jpg",
        width: 240,
        style: { borderRadius: 12 },
      },
      {
        id: "el_room",
        type: "image",
        src: "https://cdn.stayline.example/rooms/{{ bookingUrl }}.jpg",
      },
      { id: "el_gone", type: "image", src: "https://cdn.stayline.example/missing.jpg" },
    ],
    {
      "el_t.text":
        "<h2>The pool</h2><p>Opens <strong>Monday</strong>, <em>weather permitting</em>.</p>",
      "el_pool.alt": "The pool",
      "el_room.alt": "Your room",
      "el_gone.alt": "Gone",
    },
  );
  await page.route("https://cdn.stayline.example/**", (route) =>
    route.request().url().endsWith("missing.jpg")
      ? route.fulfill({ status: 404 })
      : route.fulfill({ body: PIXEL, contentType: "image/png" }),
  );
  await signIn(page, person);
  await openTemplate(page);

  const sheet = designer(page).getByTestId("email-body");
  await expect(sheet).toHaveCSS("background-color", "rgb(245, 238, 230)");
  await expect(sheet).toHaveCSS("border-top-left-radius", "12px");
  await expect(sheet).toHaveCSS("padding-top", "24px");
  await expect(sheet).toHaveCSS("padding-left", "32px");

  const text = body(page).getByTestId("email-text");
  await expect(text.locator("h2")).toHaveText("The pool");
  await expect(text.locator("strong")).toHaveText("Monday");
  await expect(text.locator("strong")).toHaveCSS("font-weight", "700");
  await expect(text.locator("em")).toHaveCSS("font-style", "italic");
  await expect(text).toHaveCSS("text-align", "center");

  const pool = body(page).getByRole("img", { name: "The pool" });
  await expect(pool).toHaveAttribute("src", "https://cdn.stayline.example/pool.jpg");
  await expect(pool).toHaveCSS("width", "240px");
  await expect(pool).toHaveCSS("border-top-left-radius", "12px");
  // A URL with Liquid can't load until there's data: its placeholder shows the URL.
  await expect(body(page)).toContainText("https://cdn.stayline.example/rooms/{{ bookingUrl }}.jpg");
  await expect(body(page).getByRole("img", { name: "Your room" })).toHaveCount(0);
  // One that fails to load falls back to the placeholder.
  await expect(body(page)).toContainText("The image didn't load");
  await expect(body(page).getByRole("img", { name: "Gone" })).toHaveCount(0);
});

test("padding takes 0 on a side, and a Section's side margin insets it on the canvas and in the preview", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_hi", type: "text" },
      {
        id: "el_hero",
        type: "section",
        style: {
          backgroundImage: "https://cdn.stayline.example/hero.jpg",
          backgroundColor: "#1f2937",
        },
        children: [],
      },
    ],
    { "el_hi.text": "Hi" },
  );
  await signIn(page, person);
  await openTemplate(page);

  await body(page).getByRole("button", { name: 'Text "Hi"', exact: true }).click();
  await openMoreStyles(page);
  await properties(page)
    .getByRole("combobox", { name: "Space around" })
    .selectOption({ label: "Custom…" });
  const padding = properties(page).getByRole("group", { name: "Space around" });
  // Without its own, an Element shows MJML's 10 px by 25 px, side by side.
  await expect(padding.getByLabel("Same on all sides")).not.toBeChecked();
  await expect(padding.getByLabel("Left", { exact: true })).toHaveAttribute("placeholder", "25");
  await padding.getByLabel("Top", { exact: true }).fill("0");
  await padding.getByLabel("Right", { exact: true }).fill("20");
  await padding.getByLabel("Bottom", { exact: true }).fill("0");
  await padding.getByLabel("Left", { exact: true }).fill("20");
  // Selected, it's edited in place, in the same box.
  await expect(richText(page).editor.locator("xpath=../..")).toHaveCSS("padding-top", "0px");
  await expect(richText(page).editor.locator("xpath=../..")).toHaveCSS("padding-left", "20px");
  // 05 isn't a number of pixels.
  await padding.getByLabel("Top", { exact: true }).fill("05");
  await expect(padding).toContainText("A whole number from 0 to 999");
  await padding.getByLabel("Top", { exact: true }).fill("0");

  const hero = body(page).getByRole("button", { name: "Box (background image)", exact: true });
  await pointAtBlockOf(page, hero);
  await hero.click();
  await openMoreStyles(page);
  await properties(page)
    .getByLabel("Space at the sides", { exact: true })
    .selectOption({ label: "Medium" });
  await expect(body(page).getByTestId("section-box")).toHaveCSS("margin-right", "20px");

  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  const design = await storedDesign(person);
  expect(design.elements).toMatchObject([
    { id: "el_hi", style: { padding: "0px 20px" } },
    { id: "el_hero", style: { margin: 20 } },
  ]);
  await checkPreview(page, (html) => {
    expect(html).toMatch(/padding:0px 20px;[^>]*>[\s\S]*?Hi/);
    expect(html).toMatch(/padding-left:20px;padding-right:20px;/);
    expect(html).toContain("max-width:560px");
  });
});

test('a column with blocks shows its "+" at their end only while it\'s pointed at, focused or holds the selection', async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      {
        id: "el_row",
        type: "columns",
        children: [[{ id: "el_left", type: "text" }], [{ id: "el_right", type: "text" }]],
      },
    ],
    { "el_left.text": "Left", "el_right.text": "Right" },
  );
  await signIn(page, person);
  await openTemplate(page);

  const first = body(page).getByRole("button", {
    name: "Add a block here, at position 2 in Column 1 of 2 columns",
  });
  const second = body(page).getByRole("button", {
    name: "Add a block here, at position 2 in Column 2 of 2 columns",
  });
  await page.mouse.move(0, 0);
  await expect(first).toHaveCSS("opacity", "0");
  await expect(second).toHaveCSS("opacity", "0");

  // Pointed at: only that column's.
  await body(page).getByRole("list", { name: "Column 1 of 2 columns" }).hover();
  await expect(first).toHaveCSS("opacity", "1");
  await expect(second).toHaveCSS("opacity", "0");
  await page.mouse.move(0, 0);
  await expect(first).toHaveCSS("opacity", "0");

  // Holding the selected Element, whose text takes the focus to be typed in.
  await body(page).getByRole("button", { name: 'Text "Right"', exact: true }).click();
  await expect(richText(page).editor).toBeFocused();
  await page.mouse.move(0, 0);
  await expect(second).toHaveCSS("opacity", "1");
  await expect(first).toHaveCSS("opacity", "0");

  // Focused from the keyboard, and still named for a screen reader.
  await first.focus();
  await expect(first).toHaveCSS("opacity", "1");
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(first).toHaveCSS("opacity", "1");
});

test("the rich editor's toolbar, the link form and the padding fields fit without scrolling sideways at 390, 820 and 1280 px", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], {
    "el_hi.text":
      "<p>A long word: <strong>Supercalifragilisticexpialidocious</strong> {{ guest.firstName }}</p>",
  });
  await signIn(page, person);
  await openTemplate(page);

  for (const width of [1280, 820, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    // Selected once, it stays selected, edited in place.
    if (width === 1280) {
      await body(page)
        .getByRole("button", { name: /^Text "A long word/ })
        .click();
    }
    const { editor, toolbar } = richText(page);
    await expect(toolbar).toBeVisible();
    // Words selected: the floating toolbar, with Link.
    await editor.getByText("Supercalifragilisticexpialidocious").dblclick();
    await toolbar.getByRole("button", { name: "Link" }).click();
    const link = designer(page).getByRole("group", { name: "Link" });
    await expect(link).toBeVisible();
    // On a phone a text is typed on the canvas with nothing over it: no Properties for it there.
    if (width >= 640) {
      await openMoreStyles(page);
      await expect(properties(page).getByRole("combobox", { name: "Space around" })).toBeVisible();
    }
    const scrolls = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrolls, `at ${width} px`).toBeLessThanOrEqual(width);
    // Its content is no wider than the pane itself.
    const pane =
      width < 640
        ? 0
        : await properties(page).evaluate(
            (node) => node.scrollWidth - (node as HTMLElement).offsetWidth,
          );
    expect(pane, `the Properties pane at ${width} px`).toBeLessThanOrEqual(0);
    await link.getByRole("button", { name: "Cancel" }).click();
  }
});

test("the formatting toolbar is one Tab stop: the arrow keys move along it, Home and End to its ends, Enter presses, and its menus work from the keyboard", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "<p>Hello</p>" });
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "Hello"', exact: true }).click();
  const { editor, toolbar } = richText(page);
  await editor.click();
  // Two clicks on the same spot can read as a double click, which selects a word: the caret only.
  await page.keyboard.press("End");

  // Shift+Tab from the text reaches the toolbar's one stop: its first control, Text style.
  await page.keyboard.press("Shift+Tab");
  const style = toolbar.getByRole("button", { name: /^Text style/ });
  await expect(style).toBeFocused();
  await expect(style).toHaveAccessibleName("Text style: Paragraph");
  await expect(toolbar.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(toolbar.getByRole("button", { name: "Bold" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(style).toBeFocused();
  // Its menu opens at the style the text has; the arrows move along it, Enter picks one.
  await page.keyboard.press("ArrowDown");
  const styles = page.getByRole("menu", { name: "Text style" });
  await expect(styles.getByRole("menuitemradio", { name: "Paragraph" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(styles.getByRole("menuitemradio", { name: "Heading 1" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(styles).toBeHidden();
  await expect(editor.locator("h2")).toHaveText("Hello");
  await expect(style).toHaveAccessibleName("Text style: Heading 2");
  // A pressed control hands the focus back to the text; Shift+Tab returns to the one last used.
  await expect(editor).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(style).toBeFocused();
  await expect(toolbar.locator('[tabindex="0"]')).toHaveCount(1);
  // Escape closes a menu without a change, the focus back on its control.
  await page.keyboard.press("Enter");
  await expect(styles.getByRole("menuitemradio", { name: "Heading 2" })).toBeFocused();
  await expect(styles.getByRole("menuitemradio", { name: "Heading 2" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(styles).toBeHidden();
  await expect(style).toBeFocused();
  await page.keyboard.press("End");
  await expect(toolbar.getByRole("button", { name: "Clear formatting" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  // The size of the selected words: its menu opens at the size they have, Escape closes it.
  const size = toolbar.getByRole("button", { name: /^Size of the selected text/ });
  await expect(size).toBeFocused();
  await page.keyboard.press("Enter");
  const sizes = page.getByRole("menu", { name: "Text size" });
  await expect(sizes.getByRole("menuitemradio", { name: "Block's size" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sizes).toBeHidden();
  await expect(size).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(toolbar.getByLabel("Colour of the selected text")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  const alignment = toolbar.getByRole("button", { name: /^Alignment/ });
  await expect(alignment).toBeFocused();
  await page.keyboard.press("Enter");
  const alignments = page.getByRole("menu", { name: "Alignment" });
  await expect(alignments.getByRole("menuitemradio", { name: "Align left" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(alignment).toHaveAccessibleName("Alignment: Centre");
  await expect(editor.locator("h2")).toHaveCSS("text-align", "center");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Home");
  await expect(style).toBeFocused();

  await page.getByRole("banner").getByText("Saved", { exact: true }).waitFor();
  // A text of one paragraph: its block's alignment, none of the heading's own.
  await expect.poll(() => enUsText(person, "el_hi.text")).toBe("<h2>Hello</h2>");
  await expect
    .poll(
      async () =>
        (
          (await (await api(person, "GET", `/v1/templates/${template}/body-design`)).json()) as {
            design: { elements: { style?: unknown }[] };
          }
        ).design.elements[0]?.style,
    )
    .toEqual({ align: "center" });
});

test("the designer stays put while the subject and preview text load, so a click aimed at the canvas lands there", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_hi", type: "text" }], { "el_hi.text": "<p>Hello</p>" });
  // The designer's top, every frame from the page's first.
  await page.addInitScript(() => {
    const tops: number[] = [];
    Object.assign(window, { designerTops: tops });
    const each = () => {
      const shown = document.querySelector('[aria-label="Email designer"]');
      const top = shown && Math.round(shown.getBoundingClientRect().top);
      if (top !== null && tops.at(-1) !== top) tops.push(top);
      requestAnimationFrame(each);
    };
    requestAnimationFrame(each);
  });
  await signIn(page, person);
  await openTemplate(page);
  await page.reload();
  const lines = page.getByRole("region", { name: "Subject and preview text" });
  await expect(lines.getByRole("textbox", { name: "Subject" })).toBeVisible();
  await expect(lines.getByRole("textbox", { name: "Preview text" })).toBeVisible();
  await expect(lines.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(body(page).getByText("Hello", { exact: true })).toBeVisible();
  const tops = await page.evaluate(
    () => (window as unknown as { designerTops: number[] }).designerTops,
  );
  expect(tops).toHaveLength(1);
});

test("opening a Template without a design, untouched, leaves nothing to publish", async ({
  page,
}) => {
  const person = await seedStayline();
  await signIn(page, person);
  await publish(page);
  const header = page.getByRole("banner");
  await expect(header).not.toContainText(WAITING);

  await openTemplate(page);
  await expect(topLevel(page)).toHaveCount(3);
  await expect(header).not.toContainText(WAITING);
  await expect(await changesItem(page, "Go back to the live version")).toBeDisabled();
  await page.keyboard.press("Escape");
});

test("after Go back to the live version, the designer's Undo brings the dropped blocks back, as the toast's does", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_a", type: "text" }], { "el_a.text": "First" });
  await signIn(page, person);
  await publish(page);
  await openTemplate(page);
  await paletteItem(page, "Divider").click();
  await expect(topLevel(page)).toHaveCount(2);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  await (await changesItem(page, "Go back to the live version")).click();
  await page
    .getByRole("dialog", { name: "Go back to the live version?" })
    .getByRole("button", { name: "Go back to the live version" })
    .click();
  await expect(topLevel(page)).toHaveCount(1);
  const toast = page.getByRole("status").filter({ hasText: "Back to the live version" });
  await expect(toast).toBeVisible();
  // The designer's history starts again, but its Undo isn't grey: it brings them back.
  const undo = designer(page).getByRole("button", { name: "Undo", exact: true });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(topLevel(page)).toHaveCount(2);
  await expect(toast).toHaveCount(0);
  await expect(undo).toBeDisabled();
});

test("an image Element's picture is uploaded in place and drawn on the canvas", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_pic", type: "image", src: "https://example.com/x.png" }], {
    "el_pic.alt": "Our lobby",
  });
  await signIn(page, person);
  await openTemplate(page);
  await topLevel(page).first().click();

  await properties(page)
    .getByLabel("Image file")
    .setInputFiles({ name: "lobby.png", mimeType: "image/png", buffer: PIXEL });
  // The upload shows by its file name; its address is folded away, under the address choice.
  await expect(properties(page)).toContainText("Uploaded: lobby.png");
  const address = properties(page).getByLabel("Image address", { exact: true });
  await expect(address).toBeHidden();
  await properties(page).getByText("Use an image address instead").click();
  await expect(address).toHaveValue(/\/images\/.+\.png$/);
  const uploaded = await address.inputValue();
  await expect(body(page).getByRole("img", { name: "Our lobby" })).toHaveAttribute("src", uploaded);
});

test("a new Image is uploaded on the canvas, with one Upload image button", async ({ page }) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_a", type: "text" }], { "el_a.text": "First" });
  await signIn(page, person);
  await openTemplate(page);
  await paletteItem(page, "Image").click();
  await expect(page.getByRole("button", { name: "Upload image" })).toHaveCount(1);
  const picture = body(page).getByRole("group", { name: "Image" });
  await expect(picture.getByRole("button", { name: "Upload image" })).toBeVisible();
  await picture
    .getByLabel("Image file")
    .setInputFiles({ name: "lobby.png", mimeType: "image/png", buffer: PIXEL });
  await expect(body(page).locator("img")).toHaveAttribute("src", /\/images\/.+\.png$/);
});

test("a new Button asks for its text and link on the canvas, and never shows the raw URL", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(person, [{ id: "el_a", type: "text" }], { "el_a.text": "First" });
  await signIn(page, person);
  await openTemplate(page);
  await paletteItem(page, "Button").click();
  const ask = body(page).getByRole("dialog", { name: "New button" });
  await expect(ask.getByLabel("Button text")).toBeFocused();
  await page.keyboard.type("See your booking");
  await ask.getByLabel("Where it goes").fill("stayline.example/booking");
  await ask.getByRole("button", { name: "Done" }).click();
  await expect(ask).toHaveCount(0);
  const button = body(page).getByRole("button", { name: 'Button "See your booking"', exact: true });
  await expect(button).toBeVisible();
  await expect(body(page)).not.toContainText("https://");
  // Properties shows the link at once, not the starting "https://".
  await expect(properties(page).getByLabel("Link", { exact: true })).toHaveValue(
    "https://stayline.example/booking",
    { timeout: 500 },
  );
  await expect
    .poll(async () =>
      JSON.stringify(
        await (await api(person, "GET", `/v1/templates/${template}/body-design`)).json(),
      ),
    )
    .toContain("https://stayline.example/booking");
});

test("a + between Elements adds one right there", async ({ page }) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_a", type: "text" },
      { id: "el_b", type: "text" },
    ],
    { "el_a.text": "First", "el_b.text": "Second" },
  );
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("listitem", { name: 'Text "Second"' }).hover();
  await body(page)
    .getByRole("button", { name: /^Add a block here, at position 2/ })
    .click();
  await page.getByRole("menuitem", { name: "Divider" }).click();
  const names = () =>
    topLevel(page).evaluateAll((items) => items.map((i) => i.getAttribute("aria-label")));
  await expect.poll(names).toEqual(['Text "First"', "Divider", 'Text "Second"']);
});

test("the selected Element moves up and down and duplicates from its panel, and adding says where", async ({
  page,
}) => {
  const person = await seedStayline();
  await seedDesign(
    person,
    [
      { id: "el_a", type: "text" },
      { id: "el_b", type: "text" },
    ],
    { "el_a.text": "First", "el_b.text": "Second" },
  );
  await signIn(page, person);
  await openTemplate(page);
  await body(page).getByRole("button", { name: 'Text "First"', exact: true }).click();

  await paletteItem(page, "Divider").click();
  await expect(designer(page).getByRole("status").filter({ hasText: "added." })).toHaveText(
    "Divider added.",
  );

  // On the selected block's toolbar on the canvas.
  await page.getByTestId("move-handles").getByRole("button", { name: "Move down" }).click();
  await expect(topLevel(page)).toHaveCount(3);
  const names = () =>
    topLevel(page).evaluateAll((items) => items.map((i) => i.getAttribute("aria-label")));
  await expect.poll(names).toEqual(['Text "First"', 'Text "Second"', "Divider"]);
  await expect(
    page.getByTestId("move-handles").getByRole("button", { name: "Move down" }),
  ).toBeDisabled();

  await body(page).getByRole("button", { name: 'Text "Second"', exact: true }).click();
  await properties(page).getByRole("button", { name: 'Duplicate Text "Second"' }).click();
  await expect.poll(names).toEqual(['Text "First"', 'Text "Second"', 'Text "Second"', "Divider"]);
});
