import { expect, test, type Locator, type Page } from "@playwright/test";
import { body, openDesigner, properties, seedDesign, template } from "./designer-kit.ts";
import { asPerson, type SeededPerson } from "./seed.ts";
import { mouseClick } from "./ui.ts";

/**
 * A picture's address cleared and typed again, as a person edits it: with Backspace to nothing,
 * then a new one. What they chose ("Another image") and the field they're typing in stay
 * where they are throughout; an empty address is no picture yet. Real mouse and keys, 1280 px.
 */

const design = [
  {
    id: "el_box",
    type: "section",
    style: { backgroundImage: "https://example.com/a.png" },
    children: [{ id: "el_in", type: "text" }],
  },
  {
    id: "el_cols",
    type: "columns",
    style: { row: { backgroundImage: "https://example.com/r.png" } },
    children: [[{ id: "el_l", type: "text" }], [{ id: "el_r", type: "text" }]],
  },
  { id: "el_pic", type: "image", src: "https://example.com/p.png" },
  { id: "el_logo", type: "logo", src: "https://example.com/l.png" },
];
const words = {
  "el_in.text": "<p>In the box</p>",
  "el_l.text": "<p>Left</p>",
  "el_r.text": "<p>Right</p>",
  "el_pic.alt": "A photo",
};

type Stored = {
  id: string;
  src?: string;
  style?: { backgroundImage?: string; row?: { backgroundImage?: string } };
};

async function stored(person: SeededPerson, id: string): Promise<Stored | undefined> {
  const response = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  const { design: saved } = (await response.json()) as { design: { elements: Stored[] } };
  return saved.elements.find((element) => element.id === id);
}

/** Clears `field` with Backspace, one key at a time, checking `stays` after each, then types `next`. */
async function retype(page: Page, field: Locator, next: string, stays: () => Promise<void>) {
  await mouseClick(page, field);
  // To its end: End, or (on a Mac, where End scrolls) Cmd+Right.
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+ArrowRight");
  const length = (await field.inputValue()).length;
  for (let key = 0; key < length; key++) {
    await page.keyboard.press("Backspace");
    if (key % 6 === 0 || key === length - 1) await stays();
  }
  await expect(field).toHaveValue("");
  await stays();
  await page.keyboard.type(next);
  await stays();
  await expect(field).toHaveValue(next);
}

test("a Box's background address cleared with Backspace and typed again: still its own picture, the field in place, its name following", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await mouseClick(
    page,
    body(page).getByRole("button", { name: "Box (background image)", exact: true }),
  );
  const mode = properties(page).getByRole("combobox", { name: "Background image", exact: true });
  await expect(mode).toHaveValue("own");
  const address = properties(page).getByRole("textbox", { name: "Background image address" });
  await retype(page, address, "https://example.com/b.png", async () => {
    await expect(mode).toHaveValue("own");
    await expect(address).toBeFocused();
  });
  await expect
    .poll(async () => (await stored(person, "el_box"))?.style?.backgroundImage)
    .toBe("https://example.com/b.png");
  await expect(
    body(page).getByRole("button", { name: "Box (background image)", exact: true }),
  ).toBeVisible();

  // Emptied and left: no picture yet, and the Box isn't called one with a picture.
  await address.press("ControlOrMeta+a");
  await address.press("Backspace");
  await expect
    .poll(async () => (await stored(person, "el_box"))?.style?.backgroundImage)
    .toBe(undefined);
  await expect(mode).toHaveValue("own");
  await expect(body(page).getByRole("button", { name: "Box", exact: true })).toBeVisible();
  // Only None takes the choice away.
  await mode.selectOption("none");
  await expect(address).toHaveCount(0);
  // A picture of its own chosen again: no picture yet, so the Box isn't called one with a picture.
  await mode.selectOption("own");
  await expect(properties(page).getByRole("button", { name: "Upload image" })).toBeVisible();
  await expect(body(page).getByRole("button", { name: "Box", exact: true })).toBeVisible();
});

test("a Columns row's background address cleared with Backspace and typed again stays its own picture, the field in place", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^2 columns/ }));
  const mode = properties(page).getByRole("combobox", { name: "Row background image" });
  await expect(mode).toHaveValue("own");
  const address = properties(page).getByRole("textbox", { name: "Row background image address" });
  await retype(page, address, "https://example.com/s.png", async () => {
    await expect(mode).toHaveValue("own");
    await expect(address).toBeFocused();
  });
  await expect
    .poll(async () => (await stored(person, "el_cols"))?.style?.row?.backgroundImage)
    .toBe("https://example.com/s.png");
});

test("an Image's and a Logo's address cleared with Backspace and typed again: the picture stays their own and the field keeps the focus", async ({
  page,
}) => {
  const person = await seedDesign(design, words);
  await openDesigner(page, person);
  await mouseClick(page, body(page).getByRole("button", { name: /^Image/ }));
  const picture = properties(page).getByRole("combobox", { name: "Image", exact: true });
  const image = properties(page).getByRole("textbox", { name: "Image address" });
  await retype(page, image, "https://example.com/q.png", async () => {
    await expect(picture).toHaveValue("own");
    await expect(image).toBeFocused();
  });
  await expect
    .poll(async () => (await stored(person, "el_pic"))?.src)
    .toBe("https://example.com/q.png");

  await mouseClick(page, body(page).getByRole("button", { name: /^Logo/ }));
  const choice = properties(page).getByRole("combobox", { name: "Image", exact: true });
  const logo = properties(page).getByRole("textbox", { name: "Image address" });
  await retype(page, logo, "https://example.com/m.png", async () => {
    await expect(choice).toHaveValue("own");
    await expect(logo).toBeFocused();
  });
  await expect
    .poll(async () => (await stored(person, "el_logo"))?.src)
    .toBe("https://example.com/m.png");
});
