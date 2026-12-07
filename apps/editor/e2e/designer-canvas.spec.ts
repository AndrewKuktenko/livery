import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  designer,
  openDesigner,
  paletteItem,
  PHONE,
  properties,
  saved,
  scrollsSideways,
  seedDesign,
  selectBlock,
  template,
} from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick, pointAtBlockOf } from "./ui.ts";

/**
 * The canvas as a manager handles it: a Box's picture shows where it's designed, a Box and
 * Columns are picked by a click anywhere in them, the selected block's tools are the same small
 * icons everywhere and stay clear of the page's header, and a new Button's question goes away
 * when it's left. Driven with the real mouse, at a computer's size and a phone's.
 */

const COMPUTER = { width: 1280, height: 860 };

/** A 1 × 1 PNG, for the pictures the canvas loads and the logo uploaded. */
const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const HERO = "https://cdn.harbour.example/hero.svg";
const STRIPE = "https://cdn.harbour.example/stripe.svg";
/** A harbour at dusk and a sandy stripe: pictures a person can tell are there. */
const PICTURES: Record<string, string> = {
  [HERO]: `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="240" viewBox="0 0 600 240"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3a5f"/><stop offset="1" stop-color="#e98a5b"/></linearGradient></defs><rect width="600" height="240" fill="url(#sky)"/><circle cx="450" cy="150" r="42" fill="#fde68a"/><path d="M0 180h600v60H0z" fill="#12314d"/><path d="M90 180l40-70 40 70z" fill="#f8fafc"/><path d="M60 182h140l-18 22H78z" fill="#7c2d12"/></svg>`,
  [STRIPE]: `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect width="120" height="120" fill="#fef3c7"/><path d="M0 120L120 0M-60 120L60 0M60 120L180 0" stroke="#fcd9a0" stroke-width="18"/></svg>`,
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/A-${name}.png`, animations: "disabled" });
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
async function boxOf(target: Locator): Promise<Box> {
  await expect(target).toBeVisible();
  const box = await target.boundingBox();
  if (!box) throw new Error("Not on screen");
  return box;
}
/** Where `target` is once the page has stopped moving under it (a new block scrolls into view). */
async function settled(page: Page, target: Locator): Promise<Box> {
  let last = await boxOf(target);
  for (let same = 0; same < 3;) {
    await page.waitForTimeout(80);
    const now = await boxOf(target);
    same = now.y === last.y && now.x === last.x ? same + 1 : 0;
    last = now;
  }
  return last;
}
function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
function within(inner: Box, outer: Box, slack = 1): boolean {
  return (
    inner.x >= outer.x - slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y >= outer.y - slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

/** The block on the canvas named `name`: its list item. */
function block(page: Page, name: string): Locator {
  return body(page).locator(`li[aria-label=${JSON.stringify(name)}]`);
}
function tools(page: Page): Locator {
  return body(page).getByTestId("move-handles");
}
/** Where the page's sticky header ends. */
async function headerBottom(page: Page): Promise<number> {
  const header = await boxOf(page.getByRole("banner"));
  // The Blocks across the canvas's top (docs/adr/0097) stay in sight under it: what's on the
  // canvas stays under them too.
  // (Where they stop once the page scrolls: their sticky top, and their height below it.)
  const blocks = designer(page).locator('section.palette[aria-label="Blocks"]:not([data-side])');
  const bar =
    (await blocks.count()) > 0
      ? (await blocks.evaluate((node) => Number.parseFloat(getComputedStyle(node).top))) +
        (await boxOf(blocks)).height
      : 0;
  return Math.max(header.y + header.height, bar);
}
/** What's under a point of the window: inside the page's header, or not. */
async function inHeader(page: Page, x: number, y: number): Promise<boolean> {
  return page.evaluate(
    ([px, py]) =>
      document.elementFromPoint(px!, py!)?.closest("header, section.palette:not([data-side])") !==
      null,
    [x, y],
  );
}

const text = (id: string) => ({ id, type: "text" });

const stay = [
  text("el_intro"),
  {
    id: "el_box",
    type: "section",
    style: {
      backgroundColor: "#1f2937",
      padding: "24px",
      backgroundImage: HERO,
      backgroundSize: "contain",
      backgroundPosition: "top",
    },
    children: [{ id: "el_boxtext", type: "text", style: { color: "#ffffff" } }],
  },
  {
    id: "el_row",
    type: "columns",
    style: { row: { backgroundImage: STRIPE, padding: "12px" } },
    children: [
      [text("el_c1")],
      [text("el_c2")],
      [{ id: "el_c3", type: "button", url: "https://example.com" }],
    ],
  },
  { id: "el_plain", type: "section", children: [text("el_inplain")] },
  { id: "el_img", type: "image", src: "https://" },
  text("el_last"),
];
const stayWords = {
  "el_intro.text": "<p>Thanks for booking with us.</p>",
  "el_boxtext.text": "<p>Your stay at the harbour</p>",
  "el_c1.text": "<p>Check-in Friday</p>",
  "el_c2.text": "<p>Check-out Sunday</p>",
  "el_c3.label": "Directions",
  "el_inplain.text": "<p>Bring your booking number.</p>",
  "el_last.text": "<p>See you soon.</p>",
};
const ROW = "3 columns";
const PICTURED = "Box (background image)";

/** `tall`: with room under the email's last words, so the page scrolls a long way. */
async function openStay(page: Page, viewport = COMPUTER, tall = false): Promise<SeededPerson> {
  const person = await seedDesign(
    tall
      ? [
          ...stay,
          ...[1, 2, 3, 4, 5].map((n) => ({ id: `el_room${n}`, type: "spacer", height: 200 })),
        ]
      : stay,
    stayWords,
  );
  await page.route("https://cdn.harbour.example/**", (route) =>
    route.fulfill({ body: PICTURES[route.request().url()], contentType: "image/svg+xml" }),
  );
  await openDesigner(page, person, viewport);
  return person;
}

test("B1: a Box's background picture, and a row's, show on the canvas with their fit and position", async ({
  page,
}) => {
  const loaded: string[] = [];
  page.on("requestfinished", (request) => loaded.push(request.url()));
  await openStay(page);

  const box = block(page, PICTURED).getByTestId("section-box");
  await expect(box).toHaveCSS("background-image", `url("${HERO}")`);
  await expect(box).toHaveCSS("background-size", "contain");
  await expect(box).toHaveCSS("background-position", "50% 0%");
  const row = block(page, ROW).getByTestId("columns-row");
  await expect(row).toHaveCSS("background-image", `url("${STRIPE}")`);
  await expect(row).toHaveCSS("background-size", "cover");
  // Painted, not only named: the canvas fetched both.
  await expect.poll(() => loaded).toEqual(expect.arrayContaining([HERO, STRIPE]));
  await shot(page, "B1-box-background-1280");

  // Changed in Properties, the canvas follows.
  await selectBlock(page, PICTURED);
  await properties(page).getByLabel("Image fit").selectOption({ label: "Cover" });
  await properties(page).getByLabel("Image position").selectOption({ label: "Bottom" });
  await expect(box).toHaveCSS("background-size", "cover");
  await expect(box).toHaveCSS("background-position", "50% 100%");
});

test("B1: an uploaded logo shows as a Box's background; the Logo block's placeholder opens the upload", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_logo", type: "logo" },
      {
        id: "el_branded",
        type: "section",
        style: { backgroundImage: "theme.logoUrl", backgroundSize: "contain", padding: "40px" },
        children: [text("el_under")],
      },
    ],
    { "el_under.text": "<p>Welcome aboard.</p>" },
  );
  await openDesigner(page, person, COMPUTER);
  const box = body(page).getByTestId("section-box");
  await expect(box).toHaveCSS("background-image", "none");

  // One click on "Your logo · Click to add it" asks for the file.
  const placeholder = body(page).getByTestId("logo-placeholder");
  await expect(placeholder).toContainText("Click to add it");
  const chooser = page.waitForEvent("filechooser");
  await mouseClick(page, placeholder);
  await (await chooser).setFiles({ name: "harbour.png", mimeType: "image/png", buffer: PIXEL });
  const logo = block(page, "Logo").locator("img");
  await expect(logo).toBeVisible();
  await expect(placeholder).toHaveCount(0);

  // The Brand's logo is now the Box's background too, as the Inbox view has it.
  const address = (await logo.getAttribute("src"))!;
  expect(address).toMatch(/\/images\/.+\.png$/);
  await expect(box).toHaveCSS("background-image", `url("${address}")`);
  await expect(box).toHaveCSS("background-size", "contain");
  await shot(page, "B1-logo-background-1280");
});

test("M3: a new Button's question closes on Escape, on a click outside and when another block is selected, and stays under the page's header", async ({
  page,
}) => {
  await openStay(page, COMPUTER, true);
  const ask = body(page).getByRole("dialog", { name: "New button" });
  const add = async () => {
    await selectBlock(page, 'Text "See you soon."');
    await mouseClick(page, paletteItem(page, "Button"));
    await expect(ask).toBeVisible();
    await expect(ask.getByLabel("Button text")).toBeFocused();
  };

  await add();
  await shot(page, "M3-new-button-1280");
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);

  // A click outside it, on the page: what was typed is kept.
  await add();
  await ask.getByLabel("Button text").fill("Book again");
  const title = await boxOf(page.getByRole("heading", { level: 1 }));
  await page.mouse.click(title.x + title.width + 40, title.y + title.height / 2);
  await expect(ask).toHaveCount(0);
  await expect(block(page, 'Button "Book again"')).toBeVisible();

  // Another block selected.
  await add();
  await selectBlock(page, 'Text "Thanks for booking with us."');
  await expect(ask).toHaveCount(0);

  // Still open, the page scrolled until it reaches the header: the header stays on top.
  await add();
  const from = await settled(page, ask);
  const edge = await headerBottom(page);
  await page.mouse.move(from.x + from.width / 2, from.y - 60);
  await page.mouse.wheel(0, from.y - edge + 30);
  await expect.poll(async () => (await boxOf(ask)).y).toBeLessThan(edge - 10);
  const now = await boxOf(ask);
  expect(await inHeader(page, now.x + now.width / 2, edge - 6)).toBe(true);
  await shot(page, "M3-under-header-1280");
});

test("M6: a Box and Columns are selected by a click on their own space, and selecting moves nothing", async ({
  page,
}) => {
  await openStay(page);
  const box = block(page, PICTURED);
  const inside = box.getByText("Your stay at the harbour");
  const below = block(page, 'Text "See you soon."');
  const before = { box: await boxOf(box), inside: await boxOf(inside), below: await boxOf(below) };

  // Its padding, between its edge and its text.
  const frame = await boxOf(box.getByTestId("section-box"));
  await page.mouse.click(frame.x + frame.width - 10, frame.y + frame.height - 6);
  await expect(properties(page).getByRole("heading", { name: PICTURED })).toBeVisible();
  const label = box.getByRole("button", { name: PICTURED, exact: true });
  await expect(label).toHaveAttribute("aria-pressed", "true");
  // Its name shows while it's selected, wherever the pointer goes.
  await page.mouse.move(5, 400);
  await expect(label).toHaveCSS("color", /^(?!rgba\(0, 0, 0, 0\)).+$/);
  expect(await boxOf(box)).toEqual(before.box);
  expect(await boxOf(inside)).toEqual(before.inside);
  expect(await boxOf(below)).toEqual(before.below);
  // The Box's name is alone in the tab over the Box's top edge (no "Add here" beside it), clear
  // of its tools; it ends before them.
  await expect(box.getByRole("button", { name: /^Add blocks to/ })).toHaveCount(0);
  const bar = await boxOf(tools(page));
  await expect(label).toHaveCSS("text-overflow", "ellipsis");
  const strip = await boxOf(label);
  expect(overlap(strip, bar)).toBe(false);
  expect(strip.x + strip.width).toBeLessThanOrEqual(bar.x);
  // The tab is over the Box's top edge, taking no room in the email.
  expect(strip.y + strip.height).toBeLessThanOrEqual(frame.y + 1);
  await shot(page, "M6-box-selected-1280");

  // Columns: the row's own padding, then a column's empty space under its text.
  const row = block(page, ROW);
  const rowFrame = await boxOf(row.getByTestId("columns-row"));
  const rowBefore = await boxOf(row.getByText("Check-in Friday"));
  // (Clear of the "+" in the middle of its top edge.)
  await page.mouse.click(rowFrame.x + rowFrame.width / 4, rowFrame.y + 5);
  await expect(properties(page).getByRole("heading", { name: ROW })).toBeVisible();
  expect(await boxOf(row.getByText("Check-in Friday"))).toEqual(rowBefore);
  await selectBlock(page, 'Text "See you soon."');
  // Which column ends first, and which the row is as tall as, is up to how the words wrap at
  // this width.
  const columns = [];
  for (const number of [1, 2, 3]) {
    columns.push(await boxOf(row.getByRole("list", { name: `Column ${number} of ${ROW}` })));
  }
  columns.sort((one, other) => one.y + one.height - (other.y + other.height));
  const first = columns[0]!;
  const tallest = columns.at(-1)!;
  // Below the shorter column's blocks, where the row is as tall as its tallest column.
  expect(tallest.y + tallest.height).toBeGreaterThan(first.y + first.height + 8);
  await page.mouse.click(first.x + first.width / 2, tallest.y + tallest.height - 3);
  await expect(properties(page).getByRole("heading", { name: ROW })).toBeVisible();
  await expect(row.getByRole("button", { name: ROW, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await shot(page, "M6-columns-selected-1280");

  // A click on what it holds picks that, not the Box.
  const held = await boxOf(inside);
  await page.mouse.click(held.x + 20, held.y + held.height / 2);
  await expect(properties(page).getByRole("heading", { name: /^Text "Your stay/ })).toBeVisible();
});

test("M11: the selected block's tools are small icons with tooltips, the same for a block just added, and fit in a narrow column", async ({
  page,
}) => {
  await openStay(page);

  // In one of three columns: inside the column, on one line, over nothing beside it.
  await selectBlock(page, 'Button "Directions"');
  const column = await boxOf(block(page, ROW).getByRole("list", { name: `Column 3 of ${ROW}` }));
  let bar = await boxOf(tools(page));
  expect(bar.x).toBeGreaterThanOrEqual(column.x - 1);
  expect(bar.x + bar.width).toBeLessThanOrEqual(column.x + column.width + 1);
  expect(bar.height).toBeLessThanOrEqual(28);
  await shot(page, "M11-tools-in-column-1280");

  // The button itself is inside its column too, its words on one line.
  const face = await boxOf(block(page, 'Button "Directions"').getByTestId("button-face"));
  expect(face.x).toBeGreaterThanOrEqual(column.x);
  expect(face.x + face.width).toBeLessThanOrEqual(column.x + column.width);
  expect(face.height).toBeLessThan(50);

  // A block just added into that column: the same icons, no words, still inside it. The Text
  // opens ready to type once its editor has loaded, its formatting bar above it, and the tools
  // move up beside the bar, as tall as it: measured once the bar shows, where they stay
  // (measured before, they'd be wherever the editor's load had got to).
  await mouseClick(page, paletteItem(page, "Text"));
  await expect(tools(page).getByRole("button", { name: "Move up" })).toBeEnabled();
  await expect(body(page).getByTestId("format-bar")).toBeVisible();
  await expect(tools(page)).toHaveAttribute("data-docked", "true");
  bar = await settled(page, tools(page));
  for (const name of ["Move up", "Move down", /^Delete /]) {
    const button = tools(page).getByRole("button", { name });
    await expect(button).toHaveText("");
    await expect(button).toHaveAttribute("title", /.+/);
    expect((await boxOf(button)).width).toBeLessThanOrEqual(28);
  }
  expect(bar.x).toBeGreaterThanOrEqual(column.x - 1);
  expect(bar.x + bar.width).toBeLessThanOrEqual(column.x + column.width + 1);
  // On one line: one row of its 28 px icons, with the bar's padding and border.
  expect(bar.height).toBeLessThanOrEqual(40);
  const beside = await boxOf(block(page, 'Text "Check-out Sunday"'));
  expect(overlap(bar, beside)).toBe(false);
  await shot(page, "M11-tools-new-block-1280");

  // A top-level block's are the same size as a column's.
  await selectBlock(page, "Box");
  const top = await boxOf(tools(page).getByRole("button", { name: "Move up" }));
  expect(top.width).toBeLessThanOrEqual(28);
});

test("M11: the tools stay below the page's header while their block shows, and never sit over it", async ({
  page,
}) => {
  await openStay(page, COMPUTER, true);
  await selectBlock(page, PICTURED);
  const edge = await headerBottom(page);
  const box = block(page, PICTURED);
  const at = await boxOf(box);
  // Scrolled until the Box's top is well under the header, most of it still showing.
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.wheel(0, at.y - edge + 40);
  await expect.poll(async () => (await boxOf(box)).y).toBeLessThan(edge - 30);
  const bar = await boxOf(tools(page));
  expect(bar.y).toBeGreaterThanOrEqual(edge);
  expect(bar.y + bar.height).toBeLessThanOrEqual((await boxOf(box)).y + (await boxOf(box)).height);
  // Its bin is what a click there reaches.
  const bin = await boxOf(tools(page).getByRole("button", { name: /^Delete / }));
  const hit = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.getAttribute("aria-label"),
    [bin.x + bin.width / 2, bin.y + bin.height / 2],
  );
  expect(hit).toBe(`Delete ${PICTURED}`);
  await shot(page, "M11-tools-below-header-1280");

  // Scrolled away altogether, they go with it, under the header.
  await page.mouse.wheel(0, at.height + 200);
  await expect
    .poll(async () => (await boxOf(box)).y + (await boxOf(box)).height)
    .toBeLessThan(edge);
  const gone = await boxOf(tools(page));
  if (gone.y < edge) expect(await inHeader(page, gone.x + gone.width / 2, edge - 4)).toBe(true);
});

test("M11: a synced section's label stays readable under its tools", async ({ page }) => {
  const person = await seedDesign([text("el_hello")], { "el_hello.text": "<p>Welcome.</p>" });
  const workspace = person.workspaces.Harbour!;
  const made = await asPerson(person, workspace, "POST", "/v1/sections", {
    name: "My footer",
    content: {
      design: {
        version: 1,
        elements: [text("el_footer"), { id: "el_pic", type: "image", src: "https://" }],
      },
      texts: { "el_footer.text": { "en-US": "<p>Harbour Hotel, 1 Quay Street</p>" } },
    },
  });
  const { id } = (await made.json()) as { id: string };
  await asPerson(person, workspace, "PUT", `/v1/templates/${template}/body-design`, {
    design: {
      version: 1,
      elements: [text("el_hello"), { id: "el_sync", type: "synced", sectionId: id }],
    },
  });
  await openDesigner(page, person, COMPUTER);
  await selectBlock(page, 'Section "My footer"');
  const label = body(page).getByTestId("synced-label");
  await expect(label).toHaveText("Synced · used in 1 email");
  expect(overlap(await boxOf(tools(page)), await boxOf(label))).toBe(false);
  // Its empty picture is a plain placeholder: no address, nothing about a description.
  const synced = block(page, 'Section "My footer"');
  await expect(synced).toContainText("No image yet");
  await expect(synced).not.toContainText("https://");
  await expect(synced).not.toContainText("No description");
  await shot(page, "M11-synced-label-1280");

  // The "+" offers the section too, where the palette does, and adds it right there.
  await mouseClick(
    page,
    body(page).getByRole("button", { name: "Add a block here, at position 1 in the email" }),
  );
  const menu = body(page).getByRole("menu", { name: "Add a block here" });
  await mouseClick(page, menu.getByRole("menuitem", { name: "My footer" }));
  const add = page.getByRole("dialog", { name: 'Add "My footer"' });
  await mouseClick(page, add.getByRole("switch", { name: "Keep in sync" }));
  await mouseClick(page, add.getByRole("button", { name: "Add section" }));
  await expect
    .poll(() =>
      body(page)
        .locator(":scope > li[aria-label]")
        .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label"))),
    )
    .toEqual([
      'Text "Harbour Hotel, 1 Quay Street"',
      "Image",
      'Text "Welcome."',
      'Section "My footer"',
    ]);
});

test("blocks selected together with Shift are all outlined, an Image too", async ({ page }) => {
  await openStay(page);
  await selectBlock(page, 'Text "See you soon."');
  const image = block(page, "Image").getByRole("group", { name: "Image" });
  const plain = block(page, "Box").getByRole("button", { name: "Box", exact: true });
  const colour = () => image.evaluate((node) => getComputedStyle(node).outlineColor);
  const idle = await colour();
  await pointAtBlockOf(page, plain);
  const centre = await boxOf(plain);
  await page.keyboard.down("Shift");
  await page.mouse.click(centre.x + centre.width / 2, centre.y + centre.height / 2);
  await page.keyboard.up("Shift");
  await expect(properties(page)).toContainText("3 blocks selected");
  // The Image, in the middle of the run, wears the same outline as the two ends.
  const selected = await block(page, 'Text "See you soon."')
    .locator("[aria-pressed], [role=group]")
    .first()
    .evaluate((node) => getComputedStyle(node).outlineColor);
  expect(await colour()).toBe(selected);
  expect(await colour()).not.toBe(idle);
  await shot(page, "multi-select-image-1280");

  // A Shift-click on the Image itself ends a run there.
  await page.keyboard.press("Escape");
  await selectBlock(page, 'Text "See you soon."');
  const drop = await boxOf(image);
  await page.keyboard.down("Shift");
  await page.mouse.click(drop.x + 12, drop.y + 6);
  await page.keyboard.up("Shift");
  await expect(properties(page)).toContainText("2 blocks selected");
});

test("column guides show only where they help: an empty column, or the row pointed at or selected", async ({
  page,
}) => {
  await openStay(page);
  const row = block(page, ROW);
  const first = row.getByRole("list", { name: `Column 1 of ${ROW}` });
  // A guide is an outline: it takes no room in the email.
  const edge = () => first.evaluate((node) => getComputedStyle(node).outlineColor);
  const plainBox = block(page, "Box").getByTestId("section-box");
  const outline = () => plainBox.evaluate((node) => getComputedStyle(node).outlineColor);
  await page.mouse.move(5, 400);
  expect(await edge()).toBe("rgba(0, 0, 0, 0)");
  expect(await outline()).toBe("rgba(0, 0, 0, 0)");
  await shot(page, "guides-at-rest-1280");

  // Pointed at: the columns show.
  const at = await boxOf(first);
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(edge).not.toBe("rgba(0, 0, 0, 0)");
  await plainBox.scrollIntoViewIfNeeded();
  const boxAt = await boxOf(plainBox);
  await page.mouse.move(boxAt.x + boxAt.width / 2, boxAt.y + boxAt.height / 2);
  await expect.poll(outline).not.toBe("rgba(0, 0, 0, 0)");
  await expect.poll(edge).toBe("rgba(0, 0, 0, 0)");

  // Selected: they stay, wherever the pointer is.
  await selectBlock(page, ROW);
  await page.mouse.move(5, 400);
  await expect.poll(edge).not.toBe("rgba(0, 0, 0, 0)");
  await shot(page, "guides-selected-1280");

  // An emptied column keeps its outline, so there's somewhere to drop.
  await selectBlock(page, 'Text "Check-in Friday"');
  await mouseClick(page, tools(page).getByRole("button", { name: /^Delete / }));
  await expect(first).toContainText("Drop blocks here");
  await page.mouse.move(5, 400);
  await expect
    .poll(() =>
      first
        .locator(":scope > li")
        .last()
        .evaluate((node) => getComputedStyle(node).borderTopColor),
    )
    .not.toBe("rgba(0, 0, 0, 0)");
});

test('the "+" shows on the selected block, clear of its tools, and offers what the palette does, in its order', async ({
  page,
}) => {
  await openStay(page);
  await selectBlock(page, "Box");
  await page.mouse.move(5, 400);
  const plus = body(page).getByRole("button", {
    name: "Add a block here, at position 4 in the email",
  });
  await expect(plus).toHaveCSS("opacity", "1");
  // The gap below it has one too.
  const under = body(page).getByRole("button", {
    name: "Add a block here, at position 5 in the email",
  });
  await expect(under).toHaveCSS("opacity", "1");
  expect(overlap(await boxOf(plus), await boxOf(tools(page)))).toBe(false);

  // A text being edited: the "+" under it is clear of the formatting bar.
  await selectBlock(page, 'Text "See you soon."');
  const bar = designer(page).getByRole("toolbar", { name: "Formatting" });
  await expect(bar).toBeVisible();
  await page.mouse.move(5, 400);
  const end = body(page).getByRole("button", {
    name: "Add a block here, at position 7 in the email",
  });
  await expect(end).toHaveCSS("opacity", "1");
  expect(overlap(await boxOf(end), await boxOf(bar))).toBe(false);
  await shot(page, "plus-on-selected-1280");

  await mouseClick(page, end);
  const menu = body(page).getByRole("menu", { name: "Add a block here" });
  const offered = await menu
    .getByRole("menuitem")
    .evaluateAll((items) =>
      items.map((item) => item.querySelector("[data-name]")?.textContent ?? ""),
    );
  const palette = await designer(page)
    .getByRole("region", { name: "Blocks" })
    .locator("ul")
    .first()
    .getByRole("button")
    .allTextContents();
  expect(palette[0]).toBe("Logo");
  expect(offered.slice(0, palette.length)).toEqual(palette);
  expect(offered).toContain("Conditional block");
  // Each with its mark, as in the palette.
  await expect(menu.getByRole("menuitem", { name: "Logo" }).locator("svg")).toBeVisible();
  await shot(page, "plus-menu-1280");
  await mouseClick(page, menu.getByRole("menuitem", { name: "Divider" }));
  await expect
    .poll(() =>
      body(page)
        .locator(":scope > li[aria-label]")
        .evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")).slice(-2)),
    )
    .toEqual(['Text "See you soon."', "Divider"]);
  await saved(page);
});

test("on a phone the email reads cleanly: pictures show, an empty Image is a plain placeholder, nothing is cut off", async ({
  page,
}) => {
  await openStay(page, PHONE);
  await expect(body(page)).toContainText("See you soon.");
  expect(await scrollsSideways(page)).toBe(false);
  const box = block(page, PICTURED).getByTestId("section-box");
  await expect(box).toHaveCSS("background-image", `url("${HERO}")`);
  const image = block(page, "Image");
  await expect(image).toContainText("No image yet");
  await expect(image).not.toContainText("https://");
  await expect(image).not.toContainText("No description");
  // The columns stack, as the email's do on a phone: their words read whole.
  const one = await boxOf(block(page, 'Text "Check-in Friday"'));
  const two = await boxOf(block(page, 'Text "Check-out Sunday"'));
  expect(two.y).toBeGreaterThanOrEqual(one.y + one.height);
  expect((await boxOf(body(page).getByText("Check-in Friday"))).height).toBeLessThan(30);
  const face = await boxOf(block(page, 'Button "Directions"').getByTestId("button-face"));
  expect(within(face, await boxOf(block(page, 'Button "Directions"')))).toBe(true);
  // Every block is inside the card, side to side.
  const card = await boxOf(body(page));
  for (const item of await body(page).locator("li[aria-label]").all()) {
    const at = await boxOf(item);
    expect(at.x).toBeGreaterThanOrEqual(card.x - 1);
    expect(at.x + at.width).toBeLessThanOrEqual(card.x + card.width + 1);
  }
  await box.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await shot(page, "B1-box-background-390");
  await image.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await shot(page, "empty-image-390");

  // Arranging is for a wider screen: a tap on a Box's own space still picks it, with no tools,
  // no "+" and no question laid over the email, and nothing wider than the screen.
  await box.evaluate((node) => node.scrollIntoView({ block: "center" }));
  const frame = await boxOf(box);
  await page.mouse.click(frame.x + frame.width - 8, frame.y + frame.height - 5);
  await expect(
    block(page, PICTURED).getByRole("button", { name: PICTURED, exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(tools(page)).toHaveCount(0);
  await expect(body(page).getByRole("button", { name: /^Add a block here/ })).toHaveCount(0);
  expect(await scrollsSideways(page)).toBe(false);
  await shot(page, "M6-box-selected-390");
  await shot(page, "M11-no-tools-390");
  const button = block(page, 'Button "Directions"');
  await button.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await mouseClick(page, button.getByTestId("button-face"));
  await expect(body(page).getByRole("dialog", { name: "New button" })).toHaveCount(0);
  await expect(tools(page)).toHaveCount(0);
  expect(await scrollsSideways(page)).toBe(false);
  await shot(page, "M3-button-selected-390");
  await shot(page, "plus-none-390");
});
