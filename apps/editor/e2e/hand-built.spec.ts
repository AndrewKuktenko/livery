import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  body,
  designer,
  openDesigner,
  paletteItem,
  properties,
  saved,
  seedDesign,
  sentEmail,
  shot,
} from "./designer-kit.ts";
import { seedPerson, signIn } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * What building three real emails by hand found in the way, each fixed: the editor used only
 * with the mouse and keyboard, as a manager does.
 */

/** Whether a person can reach `target` with the mouse: nothing lies over its middle. */
async function inReach(target: Locator): Promise<boolean> {
  return target.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return top !== null && (top === node || node.contains(top));
  });
}

function tools(page: Page): Locator {
  return designer(page).getByRole("toolbar", { name: /^Tools for / });
}

/** Where `locator` ends on the right, in the window. */
async function rightEdge(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  return box ? box.x + box.width : 0;
}

test("a Blank email's paragraph, written over, sits as a Text from Blocks does: no room of its own above or below it", async ({
  page,
}) => {
  const person = await seedPerson({});
  await signIn(page, person);
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const gallery = page.getByRole("dialog", { name: "New email" });
  await gallery.getByRole("textbox", { name: "Name" }).fill("Storm update");
  // Once the gallery's previews have come, so nothing moves under the click.
  await page.waitForLoadState("networkidle");
  await expect(gallery.getByRole("radio", { name: "Blank" })).toBeChecked();
  await mouseClick(page, gallery.getByRole("button", { name: "Create email" }));
  await expect(body(page)).toBeVisible();

  // The starting paragraph written over, and a Text from Blocks after it.
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Write your message/ }));
  const editor = designer(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Bins are late this week");
  // A Text from Blocks opens with its words selected: typing takes their place.
  await mouseClick(page, paletteItem(page, "Text"));
  await expect(editor).toBeFocused();
  await page.keyboard.type("Leave them out");
  await expect(editor).toHaveText("Leave them out");
  await saved(page);

  // In the email as it's sent, neither has a margin of its own: their Space around is the room.
  const sent = await sentEmail(page, "Leave them out");
  for (const words of ["Bins are late this week", "Leave them out"]) {
    const margins = await sent
      .getByText(words, { exact: true })
      .evaluate((node) => getComputedStyle(node).margin);
    expect(margins, words).toBe("0px");
  }
});

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("a Social icon of your own is uploaded from its file, as an Image's picture is", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_follow", type: "text" }], {
    "el_follow.text": "<p>Follow us</p>",
  });
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Follow us/ }));
  await mouseClick(page, paletteItem(page, "Social"));
  const first = properties(page).getByRole("group", { name: /^Icon 1 of 3/ });
  await first.getByRole("combobox", { name: "Icon 1" }).selectOption({ label: "Custom" });

  // Its picture: Upload icon, a file picked, and the icon on the canvas is that picture.
  const chooser = page.waitForEvent("filechooser");
  await mouseClick(page, first.getByRole("button", { name: "Upload icon" }));
  await (await chooser).setFiles({ name: "app-store.png", mimeType: "image/png", buffer: PNG });
  await expect(first.getByText("Uploaded: app-store.png")).toBeVisible();
  // The address it was given stays out of the way, as an Image's does.
  await expect(first.getByRole("textbox", { name: "Icon image address" })).toBeHidden();
  await expect(
    body(page)
      .getByRole("listitem", { name: /^Social/ })
      .locator("img")
      .first(),
  ).toHaveAttribute("src", /\/images\/[0-9a-f-]+\/[0-9a-f]{64}\.png$/);
  await shot(page, "hand-social-upload");
});

test("a few words' colour is typed as its code in the formatting bar, as a block's colour is in Properties", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_foot", type: "text" }], {
    "el_foot.text": "<p>Don't want these? Unsubscribe</p>",
  });
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Don't want/ }));
  const editor = designer(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.press("End");
  for (let i = 0; i < "Unsubscribe".length; i++) await page.keyboard.press("Shift+ArrowLeft");

  const bar = page.getByRole("toolbar", { name: "Text formatting" });
  await mouseClick(page, bar.getByRole("button", { name: "Colour of the selected text" }));
  const code = page.locator('[popover][aria-label="Text colour"]').getByRole("textbox", {
    name: "Colour code",
  });
  await mouseClick(page, code);
  await page.keyboard.type("#ff8800");
  await shot(page, "hand-colour-panel");
  await page.keyboard.press("Enter");
  await expect(editor.getByText("Unsubscribe")).toHaveCSS("color", "rgb(255, 136, 0)");
  await expect(editor.getByText("Don't want these?", { exact: false })).not.toHaveCSS(
    "color",
    "rgb(255, 136, 0)",
  );
  await shot(page, "hand-colour-code");
  await saved(page);
  const sent = await sentEmail(page, "Unsubscribe");
  await expect(sent.getByText("Unsubscribe")).toHaveCSS("color", "rgb(255, 136, 0)");
});

test("a row of linked words, each coloured from the formatting bar, stays where it was typed", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_start", type: "text" }], {
    "el_start.text": "<p>Start</p>",
  });
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Start/ }));
  await mouseClick(page, paletteItem(page, "Text"));
  const editor = designer(page).getByRole("textbox", { name: "Text", exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.type("Copyright line.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second line");
  await page.keyboard.press("Enter");
  // Each word typed, linked, selected again and coloured by its code, then the caret past it.
  // The colour's field takes the focus meanwhile, and the draft saves: the text's caret stays.
  for (const [at, words] of ["Subscribe", "Help centre", "Terms"].entries()) {
    if (at > 0) await page.keyboard.type("   ");
    await page.keyboard.type(words);
    for (const _ of words) await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByRole("group", { name: "Link" }).getByRole("textbox")).toBeFocused();
    await page.keyboard.type(`example.com/${String(at)}`);
    await page.keyboard.press("Enter");
    for (const _ of words) await page.keyboard.press("Shift+ArrowLeft");
    const bar = page.getByRole("toolbar", { name: "Text formatting" });
    await mouseClick(page, bar.getByRole("button", { name: "Colour of the selected text" }));
    await mouseClick(
      page,
      page.locator('[popover][aria-label="Text colour"]').getByRole("textbox", {
        name: "Colour code",
      }),
    );
    await page.keyboard.type("#afafaf");
    await page.waitForTimeout(800);
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
  }
  await expect(editor.locator("p")).toHaveText([
    "Copyright line.",
    "Second line",
    /^Subscribe\s+Help centre\s+Terms$/,
  ]);
  await expect(editor.locator("p").nth(2).locator("a")).toHaveCount(3);
});

test("the box's + adds at its end; the next block from the palette goes after that one, and a Box goes below the box", async ({
  page,
}) => {
  const person = await seedDesign(
    [{ id: "el_box", type: "section", children: [{ id: "el_in", type: "text" }] }],
    { "el_in.text": "<p>Inside</p>" },
  );
  await openDesigner(page, person);
  const inBox = body(page).getByRole("list", { name: "Box", exact: true }).first();
  // The box pointed at: its "+" at the end of its blocks.
  await inBox.hover();
  const add = inBox.getByRole("button", { name: "Add a block here, at position 2 in Box" });
  await mouseClick(page, add);
  await mouseClick(
    page,
    page
      .getByRole("menu", { name: "Add a block here" })
      .getByRole("menuitem", { name: "Spacer", exact: true }),
  );
  // The new Spacer is selected: the next block follows it, still in the box.
  await mouseClick(page, paletteItem(page, "Text"));
  await expect(inBox.locator(":scope > li[aria-label]")).toHaveCount(3);
  // A Box goes below the box, as the designer says.
  await expect(paletteItem(page, "Box")).toBeEnabled();
  await mouseClick(page, paletteItem(page, "Box"));
  await expect(designer(page).getByRole("status").filter({ hasText: "can't go" })).toHaveText(
    "A box can't go inside another box. The new Box block was added below Box instead.",
  );
  await expect(body(page).locator(":scope > li[aria-label^='Box']")).toHaveCount(2);
});

test("with Properties lying over a 700px email, the selected block's tools stay in reach, and its bin deletes it", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_title", type: "text" },
      { id: "el_note", type: "text" },
      { id: "el_line", type: "divider" },
    ],
    { "el_title.text": "<p>Storm update</p>", "el_note.text": "<p>Bins go out on Saturday.</p>" },
    { emailWidth: "700" },
  );
  await openDesigner(page, person);
  await expect(designer(page).locator("[data-arrangement]").first()).toHaveAttribute(
    "data-arrangement",
    "over",
  );

  // A divider selected: its bin is a click away, not under the panel.
  await mouseClick(page, body(page).getByRole("button", { name: "Divider", exact: true }));
  await expect(properties(page)).toBeVisible();
  const bin = tools(page).getByRole("button", { name: "Delete Divider" });
  expect(await inReach(bin)).toBe(true);
  await shot(page, "hand-tools-over-divider");
  await mouseClick(page, bin);
  await expect(body(page).getByRole("button", { name: "Divider", exact: true })).toHaveCount(0);

  // A text open for typing: its tools beside the formatting bar are in reach too.
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Bins go out/ }));
  await expect(designer(page).getByRole("textbox", { name: "Text", exact: true })).toBeFocused();
  const textBin = tools(page).getByRole("button", { name: /^Delete Text "Bins go out/ });
  expect(await inReach(textBin)).toBe(true);
  await shot(page, "hand-tools-over-text");
  await mouseClick(page, textBin);
  await expect(body(page).getByRole("listitem", { name: /^Text "Bins go out/ })).toHaveCount(0);

  // Properties closed with their ✕, the tools go back to the block's own corner.
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Storm update/ }));
  await mouseClick(page, properties(page).getByRole("button", { name: "Close Properties" }));
  const block = body(page).getByRole("listitem", { name: /^Text "Storm update/ });
  await expect
    .poll(async () => (await rightEdge(block)) - (await rightEdge(tools(page))))
    .toBeLessThan(40);
});
