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
  template,
} from "./designer-kit.ts";
import { asPerson, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";

/**
 * What the final review of v3 found in the editor, each driven with the mouse and the keyboard as
 * a person would: every link field reads an email address with a subject and a phone number,
 * and refuses what could run code; Send reads a person written with their name, and details
 * after spaces; and the designer's shortcuts wait while anything is open over it.
 */

const NOT_A_LINK =
  "This can't be used as a link. Try a web address, an email address or a phone number.";

/** The stored design's first Element. */
async function firstElement(person: SeededPerson): Promise<Record<string, unknown>> {
  const read = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  const { design } = (await read.json()) as { design: { elements: Record<string, unknown>[] } };
  return design.elements[0]!;
}

/** Types `text` over what `field` holds, with the mouse and the keyboard, and leaves it. */
async function typeOver(page: Page, field: Locator, text: string): Promise<void> {
  await mouseClick(page, field);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
  await page.keyboard.press("Tab");
}

test("a link field reads an email address with its subject and a phone number, and refuses what isn't a link", async ({
  page,
}) => {
  const person = await seedDesign(
    [{ id: "el_go", type: "button", url: "https://stayline.example/booking" }],
    { "el_go.label": "See your booking" },
  );
  await openDesigner(page, person);
  await selectBlock(page, /^Button/);
  const link = properties(page).getByLabel("Link", { exact: true });
  await expect(link).toHaveValue("https://stayline.example/booking");

  for (const [typed, stored] of [
    ["ana@stayline.example?subject=Hi", "mailto:ana@stayline.example?subject=Hi"],
    ["+1 555 0100", "tel:+15550100"],
    ["(772) 905-2100", "tel:7729052100"],
    ["stayline.example/pool", "https://stayline.example/pool"],
  ] as const) {
    await typeOver(page, link, typed);
    await expect(link).toHaveValue(stored);
    await expect.poll(async () => (await firstElement(person)).url).toBe(stored);
  }

  // What could run code, or isn't the web's, is said and never stored.
  for (const typed of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<b>hi</b>",
    "vbscript:msgbox(1)",
    "ftp://files.stayline.example/a.zip",
    "file:///etc/hosts",
  ]) {
    await typeOver(page, link, typed);
    await expect(properties(page).getByText(NOT_A_LINK)).toBeVisible();
    await expect(link).toHaveValue(typed);
  }
  await saved(page);
  expect((await firstElement(person)).url).toBe("https://stayline.example/pool");
});

test("a new Button's form refuses a link that isn't one, and takes a phone number", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_a", type: "text" }], { "el_a.text": "<p>First</p>" });
  await openDesigner(page, person);
  await mouseClick(page, paletteItem(page, "Button"));
  const ask = body(page).getByRole("dialog", { name: "New button" });
  await expect(ask.getByLabel("Button text")).toBeFocused();
  await page.keyboard.type("Call us");
  await page.keyboard.press("Tab");
  await page.keyboard.type("javascript:alert(1)");
  await mouseClick(page, ask.getByRole("button", { name: "Done" }));

  // It says why, and stays open to fix it.
  await expect(ask.getByRole("alert")).toHaveText(NOT_A_LINK);
  await expect(ask).toBeVisible();
  await mouseClick(page, ask.getByLabel("Where it goes"));
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("(772) 905-2100");
  await mouseClick(page, ask.getByRole("button", { name: "Done" }));
  await expect(ask).toHaveCount(0);
  await expect(properties(page).getByLabel("Link", { exact: true })).toHaveValue("tel:7729052100");
  await saved(page);
  const read = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/body-design`,
  );
  const stored = JSON.stringify(await read.json());
  expect(stored).toContain("tel:7729052100");
  expect(stored).not.toContain("javascript");
});

test("a rich text's link form takes an email address with a subject and a phone number", async ({
  page,
}) => {
  const person = await seedDesign([{ id: "el_a", type: "text" }], {
    "el_a.text": "<p>Questions</p>",
  });
  await openDesigner(page, person);
  const words = body(page).getByText("Questions");
  await mouseClick(page, words);
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+k");
  const form = designer(page).getByRole("group", { name: "Link" });
  await expect(form.getByLabel("Link to")).toBeFocused();
  await page.keyboard.type("ftp://files.stayline.example/a.zip");
  await page.keyboard.press("Enter");
  await expect(form).toContainText(NOT_A_LINK);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("+1 555 0100");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await saved(page);
  const read = await asPerson(
    person,
    person.workspaces.Harbour!,
    "GET",
    `/v1/templates/${template}/slots`,
  );
  expect(JSON.stringify(await read.json())).toContain('href=\\"tel:+15550100\\"');
});

const booking = {
  template: "booking.confirmed",
  schema: {
    type: "object",
    properties: { firstName: { type: "string", title: "First name" } },
  },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking is confirmed", body: "<p>Hi {{ firstName }}</p>" },
};

test("Send reads a person written with their name, details after spaces, and an @ in a detail", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Acme Bookings" });
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  const dialog = page.getByRole("dialog", { name: /^Send “/ });
  await expect(async () => {
    const send = page.getByRole("button", { name: "Send", exact: true });
    await send.scrollIntoViewIfNeeded();
    await mouseClick(page, send);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();

  await mouseClick(page, dialog.getByLabel("Who to send to", { exact: true }));
  const lines = [
    '"Lovelace, Ada" <ada@example.com>',
    "Grace Hopper <grace@example.com>",
    "alan@example.com Alan",
    "joan@example.com, @joan",
    "one@example.com two@example.com",
  ];
  for (const line of lines) {
    // At a person's pace: keys a millisecond apart starve React's other updates, which no
    // typist does.
    await page.keyboard.type(line, { delay: 15 });
    await page.keyboard.press("Enter");
  }

  const rows = dialog.getByRole("table", { name: "Who gets what" }).getByRole("row");
  // Typed key by key, the opening quote alone never broke the box (it once did: every later key
  // was then at risk). The header, and six people: nobody is split in two, and no detail became
  // a person.
  await expect(rows).toHaveCount(7);
  await expect(rows.nth(1)).toContainText("ada@example.com");
  await expect(rows.nth(1)).toContainText("Lovelace, Ada");
  await expect(rows.nth(2)).toContainText("grace@example.com");
  await expect(rows.nth(2)).toContainText("Grace Hopper");
  await expect(rows.nth(3)).toContainText("alan@example.com");
  await expect(rows.nth(3).getByRole("cell").nth(1)).toHaveText("Alan");
  await expect(rows.nth(4)).toContainText("joan@example.com");
  await expect(rows.nth(4).getByRole("cell").nth(1)).toHaveText("@joan");
  await expect(rows.nth(5)).toContainText("one@example.com");
  await expect(rows.nth(6)).toContainText("two@example.com");
  await expect(dialog).not.toContainText("Not an email address");
  await expect(dialog.getByRole("button", { name: "Send to 6 people" })).toBeEnabled();
});

test("Delete and Ctrl+Z do nothing to the email while a dialog, a menu or a new Button's form is open over the designer", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_a", type: "text" },
      { id: "el_b", type: "text" },
    ],
    { "el_a.text": "<p>First</p>", "el_b.text": "<p>Second</p>" },
  );
  await openDesigner(page, person);
  const blocks = body(page).locator("li[data-element]");
  await expect(blocks).toHaveCount(2);

  // A change to undo, and a block selected: both shortcuts would do something.
  await mouseClick(page, paletteItem(page, "Divider"));
  await expect(blocks).toHaveCount(3);
  await saved(page);
  await selectBlock(page, /^Divider/);

  /** Presses the keys with the focus on the page itself, as after a click on nothing. */
  const pressOnPage = async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Delete");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("ControlOrMeta+Z");
  };

  // A dialog over the designer: Send test.
  const sendTest = page.getByRole("button", { name: /^Send test/ }).first();
  await sendTest.scrollIntoViewIfNeeded();
  await mouseClick(page, sendTest);
  const dialog = page.getByRole("dialog").first();
  await expect(dialog).toBeVisible();
  await pressOnPage();
  await expect(blocks).toHaveCount(3);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(blocks).toHaveCount(3);

  // A menu: Insert a field, from the subject's strip.
  const picker = page.getByRole("button", { name: "Insert a field" }).first();
  await picker.scrollIntoViewIfNeeded();
  await mouseClick(page, picker);
  await expect(page.getByRole("menu", { name: "Fields" })).toBeVisible();
  await pressOnPage();
  await expect(blocks).toHaveCount(3);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A new Button's form.
  await mouseClick(page, paletteItem(page, "Button"));
  const ask = body(page).getByRole("dialog", { name: "New button" });
  await expect(ask).toBeVisible();
  await expect(blocks).toHaveCount(4);
  await pressOnPage();
  await expect(blocks).toHaveCount(4);
  await expect(ask).toBeVisible();
  await mouseClick(page, ask.getByRole("button", { name: "Later" }));
  await expect(ask).toHaveCount(0);

  // With nothing over it they work as before: Delete removes the selected block.
  await selectBlock(page, /^Divider/);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Delete");
  await expect(blocks).toHaveCount(3);
  await expect(body(page).getByRole("button", { name: /^Divider/ })).toHaveCount(0);
});

test("a text opened by a click doesn't take the focus back from where the person went next", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_a", type: "text" },
      { id: "el_b", type: "text" },
    ],
    { "el_a.text": "<p>First</p>", "el_b.text": "<p>Second</p>" },
  );
  await openDesigner(page, person);
  // A click on a text opens it for typing a moment later. Before it has, the keyboard goes to
  // the palette, as a quick person's Tab would.
  await mouseClick(page, body(page).getByText("Second"));
  const divider = paletteItem(page, "Divider");
  await divider.focus();
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeVisible();
  // Long enough for the text to have taken the focus, if it were going to.
  await page.waitForTimeout(500);
  await expect(divider).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(body(page).locator("li[data-element]")).toHaveCount(3);

  // With the focus left where the click put it, the text takes it, as before.
  await mouseClick(page, body(page).getByText("First"));
  await expect(designer(page).locator('[role="textbox"][contenteditable="true"]')).toBeFocused();
});

test("a link's words given a colour are underlined in that colour on the canvas, not the Brand's", async ({
  page,
}) => {
  const person = await seedDesign(
    [{ id: "el_a", type: "text" }],
    {
      "el_a.text":
        '<p><a href="https://stayline.example/book"><span style="color: #ff0000">Book now</span></a></p>',
    },
    { primaryColor: "#0a7d5c" },
  );
  await openDesigner(page, person);
  const words = body(page).getByText("Book now");
  await expect(words).toHaveCSS("color", "rgb(255, 0, 0)");
  // The words draw their own underline, over the link's green one.
  await expect(words).toHaveCSS("text-decoration-line", "underline");
  await expect(words).toHaveCSS("text-decoration-color", "rgb(255, 0, 0)");
});
