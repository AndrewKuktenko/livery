import { expect, test, type Page } from "@playwright/test";
import {
  body,
  designer,
  DESKTOP,
  drag,
  properties,
  saved,
  selectBlock,
  shot,
  showView,
} from "./designer-kit.ts";
import {
  asPerson,
  joinAs,
  mailTo,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import {
  addLanguage,
  backToCanvas,
  languageButton,
  languageRow,
  makeItOurs,
  mouseClick,
  openEmailMenu,
  openFromHeader,
  openTemplateNamed,
  pickLanguage,
  showSentEmail,
} from "./ui.ts";

/**
 * A common email in several languages (docs/adr/0122): the Account writes them, once, on the
 * common email's own page, with the language tools a Workspace's email has (docs/adr/0119), and
 * every Workspace's copy gets them with the email.
 */

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

const blocks = [
  { id: "el_hello", type: "text" },
  { id: "el_hours", type: "text" },
  { id: "el_go", type: "button", url: "https://stayline.example/rules" },
];
const words: Record<string, string> = {
  "el_hello.text": "<p>Welcome to the house</p>",
  // Only numbers: it reads the same in every language, so it's never left to write.
  "el_hours.text": "<p>24/7</p>",
  "el_go.label": "Read the rules",
};

/** Any word of a language or its control: an email with one language shows none. */
const LANGUAGE_WORDS = /\b(English|French|Language|languages?|translat\w*|locale)\b/i;

/** A common email's draft, as the API holds it. */
interface Draft {
  design: { elements: { id: string; children?: { id: string }[] }[] };
  subject: string;
  preheader: string;
  texts: Record<string, string>;
  translations?: Record<
    string,
    { subject?: string; preheader?: string; texts: Record<string, string> }
  >;
}

/**
 * An Account with two Workspaces and its common "House rules": three blocks and a subject in
 * English (and whatever else `english` gives it), with each of `others`' texts written in that
 * language through the API. `more` are blocks after the three, and `fields` the email's own.
 */
async function seedCommon({
  english = {},
  others = {},
  more = [],
  fields,
}: {
  english?: Record<string, string>;
  others?: Record<string, Record<string, string>>;
  more?: object[];
  fields?: { schema: object; sample: object };
} = {}) {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  const list = `/v1/accounts/${accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", list, { name: "House rules", starter: "blank" });
  const { id } = (await made.json()) as { id: string };
  const path = `${list}/${id}`;
  await asPerson(owner, "", "PUT", `${path}/design`, {
    design: { version: 1, elements: [...blocks, ...more] },
  });
  if (fields) await asPerson(owner, "", "PUT", `${path}/details`, fields);
  for (const [slot, value] of Object.entries({ subject: "House rules", ...words, ...english })) {
    await asPerson(owner, "", "PUT", `${path}/texts/${slot}`, { value });
  }
  for (const [language, texts] of Object.entries(others)) {
    for (const [slot, value] of Object.entries(texts)) {
      await asPerson(owner, "", "PUT", `${path}/texts/${slot}/${language}`, { value });
    }
  }
  const draft = async (): Promise<Draft> =>
    ((await (await asPerson(owner, "", "GET", path)).json()) as { draft: Draft }).draft;
  return { owner, accountId, id, path, url: `/a/${accountId}/emails/${id}`, draft };
}

/** Signs the Account's Owner in and opens the common email, at `address` or its own. */
async function openCommon(
  page: Page,
  email: { owner: SeededPerson; url: string },
  address = email.url,
): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await signIn(page, email.owner);
  await page.goto(address);
  await expect(body(page)).toContainText("Welcome to the house");
}

const subjectOf = (page: Page) => page.getByLabel("Subject", { exact: true });
const previewTextOf = (page: Page) => page.getByLabel("Preview text", { exact: true });

/** The canvas's "In English" marks: one on each block whose words aren't written yet. */
const marks = (page: Page) => body(page).getByTestId("in-english");

/** What a Workspace's copy says of where it comes from, above its editor. */
const bar = (page: Page) => page.getByRole("region", { name: "From Op" });

test("a language is added from the common email's ⋯ menu, and a block, the subject and the preview text are written in French beside the English, which stays", async ({
  page,
}) => {
  const email = await seedCommon({ english: { preheader: "What to know before you arrive" } });
  await openCommon(page, email);

  // One language: no control, and no word of one.
  await expect(subjectOf(page)).toHaveText("House rules");
  await expect(languageButton(page)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(LANGUAGE_WORDS);

  // Found by part of its name, and added: the email opens in it, and the address says so.
  await addLanguage(page, "fren", "French");
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await expect(languageButton(page)).toHaveText(/French/);

  // Nothing written in French yet: each line shows the English as what it falls back to.
  await expect(subjectOf(page)).toHaveText("");
  await expect(subjectOf(page).locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "House rules",
  );
  await expect(previewTextOf(page).locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "What to know before you arrive",
  );

  await mouseClick(page, subjectOf(page));
  await page.keyboard.type("Règlement intérieur");
  await mouseClick(page, previewTextOf(page));
  await page.keyboard.type("À savoir avant votre arrivée");
  // A click on the text opens it to type: empty, with the English shown faintly behind.
  await mouseClick(page, body(page).getByText("Welcome to the house"));
  const editing = body(page).getByRole("textbox", { name: "Text" });
  await expect(editing).toBeFocused();
  await expect(editing).toHaveText("");
  await page.keyboard.type("Bienvenue à la maison");
  await expect
    .poll(async () => (await email.draft()).translations?.fr?.texts["el_hello.text"] ?? "")
    .toContain("Bienvenue à la maison");
  await saved(page);

  // French beside the English, which is as it was.
  const draft = await email.draft();
  expect(Object.keys(draft.translations ?? {})).toEqual(["fr"]);
  expect(draft.translations?.fr).toMatchObject({
    subject: "Règlement intérieur",
    preheader: "À savoir avant votre arrivée",
  });
  expect(Object.keys(draft.translations?.fr?.texts ?? {})).toEqual(["el_hello.text"]);
  expect(draft.subject).toBe("House rules");
  expect(draft.preheader).toBe("What to know before you arrive");
  expect(draft.texts).toEqual(words);

  // A reload opens the same language, with what was written.
  await page.reload();
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  await expect(previewTextOf(page)).toHaveText("À savoir avant votre arrivée");
  await expect(body(page)).toContainText("Bienvenue à la maison");
  await expect(languageButton(page)).toHaveText(/French/);

  // English is the address without a language, untouched; French stays offered.
  await pickLanguage(page, "English");
  await expect(page).not.toHaveURL(/language=/);
  await expect(subjectOf(page)).toHaveText("House rules");
  await expect(previewTextOf(page)).toHaveText("What to know before you arrive");
  await expect(body(page)).toContainText("Welcome to the house");
  await expect(languageButton(page)).toHaveText(/English/);
});

test("a language added to a common email and left without a word leaves nothing behind", async ({
  page,
}) => {
  const email = await seedCommon();
  await openCommon(page, email);
  await addLanguage(page, "german", "German");
  await expect(languageButton(page)).toHaveText(/German/);

  await pickLanguage(page, "English");
  await expect(languageButton(page)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(LANGUAGE_WORDS);
  expect("translations" in (await email.draft())).toBe(false);
});

test("a common email's address with a language's code that isn't one opens the English", async ({
  page,
}) => {
  const email = await seedCommon({ others: { fr: { subject: "Règlement intérieur" } } });
  await openCommon(page, email, `${email.url}?language=fr`);
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  // "fre" is an old code for French, "en" is English again, and the rest name no language.
  for (const code of ["fre", "en", "zzz", "French"]) {
    await page.goto(`${email.url}?language=${code}`);
    await expect(subjectOf(page)).toHaveText("House rules");
    await expect(languageButton(page)).toHaveText(/English/);
  }
  await openEmailMenu(page);
  await expect(page.getByRole("menuitem", { name: "Add a language…" })).toBeVisible();
});

test("in another language the common email's canvas marks what is still in English, and the switcher counts it", async ({
  page,
}) => {
  const email = await seedCommon();
  await openCommon(page, email);
  // English: nothing is marked.
  await expect(marks(page)).toHaveCount(0);

  await addLanguage(page, "fren", "French");
  // The text and the button, not the block that is only numbers.
  await expect(marks(page)).toHaveCount(2);
  await expect(body(page)).toContainText("Welcome to the house");
  // The subject too: three texts a French reader still gets in English.
  await expect(await languageRow(page, "French")).toContainText("3 texts still in English");
  await expect(await languageRow(page, "English")).not.toContainText("still in English");
  await shot(page, "common-languages-switcher");
  await page.keyboard.press("Escape");

  // English has no preview text: French can't start one, and says why beside it.
  await expect(previewTextOf(page)).toHaveAttribute("contenteditable", "false");
  await mouseClick(page, page.getByRole("button", { name: "About Preview text" }));
  await expect(page.getByRole("tooltip")).toContainText(
    "Write the English preview text first: every other language falls back to it.",
  );
  await page.keyboard.press("Escape");

  // Written on the canvas with the mouse and keys: French's own, and one fewer left.
  await mouseClick(page, body(page).getByText("Welcome to the house"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.type("Bienvenue à la maison");
  await expect
    .poll(async () => (await email.draft()).translations?.fr?.texts["el_hello.text"] ?? "")
    .toContain("Bienvenue à la maison");
  await saved(page);
  await page.keyboard.press("Escape");
  await expect(marks(page)).toHaveCount(1);
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
  await page.keyboard.press("Escape");
  // The English is untouched, and the button has no French: its readers get the English.
  const draft = await email.draft();
  expect(draft.texts).toEqual(words);
  expect(Object.keys(draft.translations?.fr?.texts ?? {})).toEqual(["el_hello.text"]);

  // The sent email, in French: its own text, and the English where there's none.
  const sent = await showSentEmail(page);
  await expect(sent.locator("body")).toContainText("Bienvenue à la maison");
  await expect(sent.locator("body")).toContainText("Read the rules");
  await expect(sent.locator("body")).not.toContainText("Welcome to the house");
  await backToCanvas(page);

  // Back in English: the English text, and no mark.
  await pickLanguage(page, "English");
  await expect(body(page)).toContainText("Welcome to the house");
  await expect(body(page)).not.toContainText("Bienvenue");
  await expect(marks(page)).toHaveCount(0);
});

test("a Locked block of a common email is the Account's to write in French: marked and counted until it is", async ({
  page,
}) => {
  const email = await seedCommon();
  await asPerson(email.owner, "", "PUT", `${email.path}/locks/el_hello`);
  await openCommon(page, email);
  await addLanguage(page, "fren", "French");
  // The Locked text and the button: a lock doesn't make the words anyone else's to write.
  const locked = body(page).locator("li", { hasText: "Welcome to the house" });
  await expect(locked.getByRole("img", { name: "Workspaces can't change this" })).toBeVisible();
  await expect(locked.getByTestId("in-english")).toBeVisible();
  await expect(marks(page)).toHaveCount(2);
  await expect(await languageRow(page, "French")).toContainText("3 texts still in English");
  await shot(page, "common-languages-locked");
  await page.keyboard.press("Escape");
  // The two marks sit side by side, neither over the other.
  const lock = await locked
    .getByRole("img", { name: "Workspaces can't change this" })
    .boundingBox();
  const mark = await locked.getByTestId("in-english").boundingBox();
  expect(mark!.x + mark!.width).toBeLessThanOrEqual(lock!.x);

  // Written in French, it's the Account's French in every workspace, and no longer marked.
  await mouseClick(page, body(page).getByText("Welcome to the house"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.type("Bienvenue à la maison");
  await expect
    .poll(async () => (await email.draft()).translations?.fr?.texts["el_hello.text"] ?? "")
    .toContain("Bienvenue à la maison");
  await page.keyboard.press("Escape");
  await expect(marks(page)).toHaveCount(1);
  await expect(
    body(page)
      .locator("li", { hasText: "Bienvenue à la maison" })
      .getByRole("img", { name: "Workspaces can't change this" }),
  ).toBeVisible();
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
});

test("“Remove French…” takes a language out of a common email after asking, and leaves the English and the other languages", async ({
  page,
}) => {
  const email = await seedCommon({
    others: {
      fr: { subject: "Règlement intérieur", "el_hello.text": "<p>Bienvenue à la maison</p>" },
      de: { subject: "Hausordnung" },
    },
  });
  await openCommon(page, email);
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  await expect(body(page)).toContainText("Bienvenue à la maison");

  const menu = page.getByRole("menu", { name: "Language" });
  await mouseClick(page, languageButton(page));
  await mouseClick(page, menu.getByRole("menuitem", { name: "Remove French…" }));
  const asking = page.getByRole("dialog", { name: "Remove French from this email?" });
  await expect(asking).toContainText("Recipients in French get the English");
  // Cancelled: nothing changes.
  await mouseClick(page, asking.getByRole("button", { name: "Cancel" }));
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");

  await mouseClick(page, languageButton(page));
  await mouseClick(page, menu.getByRole("menuitem", { name: "Remove French…" }));
  await mouseClick(page, asking.getByRole("button", { name: "Remove French" }));
  await expect(asking).toBeHidden();
  // Back in English, as it was; German is still the email's, French isn't.
  await expect(page).not.toHaveURL(/language=/);
  await expect(subjectOf(page)).toHaveText("House rules");
  await expect(body(page)).toContainText("Welcome to the house");
  expect((await email.draft()).translations).toEqual({ de: { subject: "Hausordnung", texts: {} } });
  await mouseClick(page, languageButton(page));
  await expect(menu.getByRole("menuitemradio")).toHaveText([/^English/, /^German/]);
  // English has no "Remove", and a language with nothing written has none either.
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await addLanguage(page, "ital", "Italian");
  await mouseClick(page, languageButton(page));
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
});

test("a block of a common email deleted and brought back with Undo keeps its French", async ({
  page,
}) => {
  const french = "<p>Bienvenue à la maison</p>";
  const email = await seedCommon({ others: { fr: { "el_hello.text": french } } });
  await openCommon(page, email);
  await selectBlock(page, /^Text "Welcome to the house/);
  await mouseClick(
    page,
    page.getByTestId("move-handles").getByRole("button", { name: /^Delete Text / }),
  );
  // Deleted, and the deletion saved: its text goes in every language.
  await expect(body(page)).not.toContainText("Welcome to the house");
  await expect.poll(async () => "translations" in (await email.draft())).toBe(false);
  expect((await email.draft()).texts["el_hello.text"]).toBeUndefined();

  // Undo: the block is back, with its English and the French the Account wrote.
  await mouseClick(
    page,
    designer(page).getByRole("toolbar", { name: "Designer" }).getByRole("button", { name: "Undo" }),
  );
  await expect(body(page)).toContainText("Welcome to the house");
  await expect
    .poll(async () => (await email.draft()).translations?.fr?.texts["el_hello.text"])
    .toBe(french);
  expect((await email.draft()).texts["el_hello.text"]).toBe(words["el_hello.text"]);
  await pickLanguage(page, "French");
  await expect(body(page)).toContainText("Bienvenue à la maison");
});

test("a block of a common email duplicated, with English open and with French open, gives each copy its French", async ({
  page,
}) => {
  const french = "<p>Bienvenue à la maison</p>";
  const email = await seedCommon({ others: { fr: { "el_hello.text": french } } });
  await openCommon(page, email);
  /** The greeting's text in each block that has it, as the draft holds it in a language. */
  const greetings = async (language: "en" | "fr") => {
    const draft = await email.draft();
    const texts = language === "en" ? draft.texts : (draft.translations?.fr?.texts ?? {});
    return Object.entries(texts)
      .filter(([slot]) => slot !== "el_hours.text" && slot !== "el_go.label")
      .map(([, text]) => text);
  };
  const duplicate = properties(page).getByRole("button", { name: /^Duplicate Text / });

  // With English open: the copy has the English, and the French the Account wrote.
  await selectBlock(page, /^Text "Welcome to the house/);
  await mouseClick(page, duplicate);
  await expect(body(page).getByText("Welcome to the house")).toHaveCount(2);
  // (The save writes a new block's other languages, then its English: each is waited for.)
  await expect.poll(() => greetings("fr")).toEqual([french, french]);
  await expect.poll(() => greetings("en")).toEqual(Array(2).fill(words["el_hello.text"]));

  // With French open: the same, of the block as French shows it.
  await pickLanguage(page, "French");
  await expect(body(page).getByText("Bienvenue à la maison")).toHaveCount(2);
  await selectBlock(page, /^Text "Bienvenue à la maison/);
  await mouseClick(page, duplicate);
  await expect(body(page).getByText("Bienvenue à la maison")).toHaveCount(3);
  await expect.poll(() => greetings("fr")).toEqual([french, french, french]);
  await expect.poll(() => greetings("en")).toEqual(Array(3).fill(words["el_hello.text"]));
  // Each block's French is its own text: three blocks, three texts.
  await saved(page);
  const draft = await email.draft();
  expect(Object.keys(draft.translations?.fr?.texts ?? {})).toHaveLength(3);
  expect(draft.design.elements).toHaveLength(blocks.length + 2);
});

test("a block of a common email dragged into a Box keeps its French", async ({ page }) => {
  const french = "<p>Bienvenue à la maison</p>";
  const email = await seedCommon({
    more: [{ id: "el_box", type: "section", children: [{ id: "el_inside", type: "text" }] }],
    english: { "el_inside.text": "<p>Good to know</p>" },
    others: { fr: { "el_hello.text": french } },
  });
  await openCommon(page, email);
  const box = body(page).getByRole("list", { name: "Box", exact: true });
  const hello = body(page).locator('li[data-element="el_hello"]');
  await hello.hover();
  await drag(page, hello.getByRole("button", { name: /^Move Text / }), box, "end");
  await expect(box.locator('li[data-element="el_hello"]')).toContainText("Welcome to the house");
  // Saved where it was dropped: in the Box, after what the Box held.
  await expect
    .poll(async () =>
      (await email.draft()).design.elements
        .find((element) => element.id === "el_box")
        ?.children?.map((child) => child.id),
    )
    .toEqual(["el_inside", "el_hello"]);
  await saved(page);
  const draft = await email.draft();
  expect(draft.translations?.fr?.texts).toEqual({ "el_hello.text": french });
  expect(draft.texts["el_hello.text"]).toBe(words["el_hello.text"]);

  await pickLanguage(page, "French");
  await expect(box.locator('li[data-element="el_hello"]')).toContainText("Bienvenue à la maison");
});

test("a common email's Send test in another language sends that language's text, and the English where it has none", async ({
  page,
}) => {
  const email = await seedCommon({ others: { fr: { subject: "Règlement intérieur" } } });
  await openCommon(page, email);
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");

  const tests = async () =>
    (await mailTo(email.owner.email)).filter((mail) => mail.subject.startsWith("[Test]"));
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  const sendTest = page.getByRole("main").getByRole("button", { name: "Send test" });
  await openFromHeader(page, sendTest, dialog);
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent to ${email.owner.email}`);
  await expect(dialog.getByRole("status")).toContainText(/would send it, in French\. It takes/);
  // The French subject, over the text French doesn't have: that goes out in English.
  expect((await tests()).map((mail) => mail.subject)).toEqual(["[Test] Règlement intérieur"]);
  expect((await tests())[0]?.text).toContain("Welcome to the house");
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));

  // Back in English, the test is the English one.
  await pickLanguage(page, "English");
  await openFromHeader(page, sendTest, dialog);
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent to ${email.owner.email}`);
  await expect(dialog.getByRole("status")).toContainText(/would send it\. It takes/);
  expect((await tests()).map((mail) => mail.subject)).toEqual([
    "[Test] Règlement intérieur",
    "[Test] House rules",
  ]);
});

test("a problem in a common email's French text names the language, never its code", async ({
  page,
}) => {
  const email = await seedCommon({
    others: { fr: { subject: "Règlement {{ reference }}" } },
  });
  await openCommon(page, email);
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Publish" }));
  const review = page.getByRole("dialog", { name: /^Publish / });
  await expect(review).toContainText(/French: .*reference/);
  await expect(review).not.toContainText(/\(fr\)|en-US|Slot|locale/);
  await expect(review.getByRole("button", { name: "Publish" })).toBeDisabled();
});

test("a block's English deleted while its French stands: the Inbox view and Send test say so in words, never as the compiler does", async ({
  page,
}) => {
  const email = await seedCommon({
    others: { fr: { "el_hello.text": "<p>Bienvenue à la maison</p>" } },
  });
  await openCommon(page, email);
  // Nothing refuses emptying the English (docs/adr/0122): the block is cleared on the canvas.
  await mouseClick(page, body(page).getByText("Welcome to the house"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await email.draft()).texts["el_hello.text"] ?? "").toBe("");
  await page.keyboard.press("Escape");

  const inWords =
    "A block's text is written in French and not in English. Write the English, or remove the French.";
  const raw = /en-US|Slot|\(written in/;
  await showView(page, "Inbox");
  await expect(designer(page)).toContainText(`Can't show it: ${inWords}`);
  await expect(page.getByRole("main")).not.toContainText(raw);

  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await openFromHeader(
    page,
    page.getByRole("main").getByRole("button", { name: "Send test" }),
    dialog,
  );
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("alert")).toHaveText(inWords);
  await expect(dialog).not.toContainText(raw);
});

test("a field only the French text uses can't be removed, and the common email's Fields say it's the French", async ({
  page,
}) => {
  const email = await seedCommon({
    fields: {
      schema: { type: "object", properties: { reference: { type: "string", title: "Reference" } } },
      sample: { reference: "HR-1" },
    },
    others: { fr: { subject: "Règlement {{ reference }}" } },
  });
  await openCommon(page, email);
  await openEmailMenu(page);
  await mouseClick(page, page.getByRole("menuitem", { name: /^Fields/ }));
  const fields = page.getByRole("dialog", { name: "Fields" });
  await mouseClick(page, fields.getByRole("button", { name: "Remove Reference" }));
  const save = fields.getByRole("button", { name: "Save fields" });
  await mouseClick(page, save);
  // The English doesn't use it: without the language's name there'd be nothing to find.
  await expect(fields.getByRole("alert")).toHaveText(
    "A field you removed is still in the email's French text. Take it out of the text first, then remove it here.",
  );
  await expect(fields).not.toContainText(/\(fr\)|locale|Slot/);

  // In the English too: both are named.
  await asPerson(email.owner, "", "PUT", `${email.path}/texts/preheader`, {
    value: "Your reference: {{ reference }}",
  });
  await mouseClick(page, save);
  await expect(fields.getByRole("alert")).toContainText(
    "still in the email's English and French text.",
  );

  // In the English alone, as on an email with one language: no language is named.
  await asPerson(email.owner, "", "DELETE", `${email.path}/languages/fr`);
  await mouseClick(page, save);
  await expect(fields.getByRole("alert")).toHaveText(
    "A field you removed is still in the email's text. Take it out of the text first, then remove it here.",
  );
});

test("publishing a common email delivers its French, and a Manager finds it on the workspace's copy", async ({
  page,
  browser,
}) => {
  const email = await seedCommon({
    others: {
      fr: { subject: "Règlement intérieur", "el_hello.text": "<p>Bienvenue à la maison</p>" },
    },
  });
  const manager = await joinAs(email.owner, "Harbor Lodge", "manager");
  await openCommon(page, email);
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Publish" }));
  const review = page.getByRole("dialog", { name: /^Publish / });
  await mouseClick(page, review.getByRole("button", { name: "Publish" }));
  await expect(review).toBeHidden();
  await expect(page.getByText("Live in 2 of 2")).toBeVisible();

  // Harbor Lodge's Manager opens the copy: the switcher is there, with French and its text.
  const theirs = await browser.newPage({ viewport: DESKTOP });
  await signInWithLink(theirs, manager.email);
  await openTemplateNamed(theirs, "house_rules");
  await expect(subjectOf(theirs)).toHaveText("House rules");
  await expect(languageButton(theirs)).toHaveText(/English/);
  await pickLanguage(theirs, "French");
  await expect(subjectOf(theirs)).toHaveText("Règlement intérieur");
  await expect(body(theirs)).toContainText("Bienvenue à la maison");
  // What the Account left in English shows the English, marked as on any email.
  await expect(body(theirs)).toContainText("Read the rules");
  await expect(marks(theirs)).toHaveCount(1);
  // Nothing was changed here: it's still the Account's email.
  await expect(bar(theirs)).toContainText("Using Op's email");
  await theirs.close();
});

const FRENCH = { subject: "Règlement intérieur", "el_hello.text": "<p>Bienvenue à la maison</p>" };

/**
 * The common email in French beside its English (or in `others`), published, and live in Harbor
 * Lodge, whose Manager is given: `french` reads the copy's French text of a Slot, as its drafts
 * have it.
 */
async function seedCopy(others: Record<string, Record<string, string>> = { fr: FRENCH }) {
  const email = await seedCommon({ others });
  const harbor = email.owner.workspaces["Harbor Lodge"]!;
  const manager = await joinAs(email.owner, "Harbor Lodge", "manager");
  /** The copy as Harbor Lodge has it: how it stands with the Account's email. */
  const copy = async () => {
    const read = await asPerson(email.owner, harbor, "GET", "/v1/templates");
    const { templates } = (await read.json()) as {
      templates: {
        key: string;
        common: { mode: string; updated: boolean; revision: number; languages: string[] } | null;
      }[];
    };
    return templates.find((template) => template.key === "house_rules")?.common ?? undefined;
  };
  /** Publishes the Account's draft, and waits for Harbor Lodge to have heard of it. */
  const publish = async () => {
    const before = (await copy())?.revision ?? 0;
    await asPerson(email.owner, "", "POST", `${email.path}/publish`, {});
    await expect.poll(async () => (await copy())?.revision ?? 0).toBeGreaterThan(before);
  };
  await publish();
  expect((await copy())?.languages).toEqual(Object.keys(others));
  const french = async (slot: string) => {
    const read = await asPerson(email.owner, harbor, "GET", "/v1/templates/house_rules/slots");
    const { locales } = (await read.json()) as {
      locales: Record<string, Record<string, { value: string; locale: string }>>;
    };
    return locales.fr?.[slot]?.value;
  };
  return { email, harbor, manager, copy, publish, french };
}

/** The open email's "Language" menu, opened with the mouse. */
async function openLanguageMenu(page: Page) {
  const menu = page.getByRole("menu", { name: "Language" });
  await expect(async () => {
    if (!(await menu.isVisible())) await mouseClick(page, languageButton(page));
    await expect(menu).toBeVisible({ timeout: 1000 });
  }).toPass();
  return menu;
}

test("a Manager changes an unlocked French text on a copy: it becomes the workspace's own version, and going back restores the Account's French", async ({
  page,
}) => {
  const { manager, copy, french } = await seedCopy();
  await page.setViewportSize(DESKTOP);
  await signInWithLink(page, manager.email);
  await openTemplateNamed(page, "house_rules");
  await pickLanguage(page, "French");
  await expect(body(page)).toContainText("Bienvenue à la maison");

  // The email's languages are the Account's: none is added here, and its French isn't removed.
  const menu = page.getByRole("menu", { name: "Language" });
  await mouseClick(page, languageButton(page));
  const add = menu.getByRole("menuitem", { name: "Add a language…" });
  await expect(add).toBeDisabled();
  await expect(add).toContainText("Op writes this email's languages.");
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The French text isn't Locked: typed over, after asking, it's this workspace's own.
  await mouseClick(page, body(page).getByText("Bienvenue à la maison"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Bienvenue chez nous");
  await makeItOurs(page);
  await expect(bar(page)).toContainText("Your version");
  await expect.poll(async () => (await french("el_hello.text")) ?? "").toContain("chez nous");
  await page.keyboard.press("Escape");
  // Its own French text or not, French stays the Account's language: still not removed here.
  await mouseClick(page, languageButton(page));
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Going back takes the Account's email again, in every language: no text of a language of
  // this workspace's own goes, so the dialog says nothing of one.
  await mouseClick(page, bar(page).getByRole("button", { name: "Go back to Op's email" }));
  const asking = page.getByRole("dialog", { name: "Go back to Op's email?" });
  await expect(asking).toContainText("replaced by Op's version");
  await expect(asking).not.toContainText("goes too");
  await mouseClick(page, asking.getByRole("button", { name: "Use theirs" }));
  await expect(bar(page)).toContainText("Using Op's email");
  await expect(languageButton(page)).toHaveText(/French/);
  await expect(body(page)).toContainText("Bienvenue à la maison");
  await expect(body(page)).not.toContainText("chez nous");
  expect(await french("el_hello.text")).toBe(FRENCH["el_hello.text"]);
  expect((await copy())?.mode).toBe("common");
});

test("Compare on a copy shows the Account's update beside the workspace's version in the language open", async ({
  page,
}) => {
  const { email, harbor, manager, copy, publish } = await seedCopy();
  // Harbor Lodge made the French greeting its own; then the Account changed its French alone.
  await asPerson(email.owner, harbor, "PUT", "/v1/templates/house_rules/slots/el_hello.text/fr", {
    value: "<p>Bienvenue chez nous</p>",
  });
  await asPerson(email.owner, "", "PUT", `${email.path}/texts/el_hello.text/fr`, {
    value: "<p>Bienvenue parmi nous</p>",
  });
  await publish();
  expect((await copy())?.updated).toBe(true);

  await page.setViewportSize(DESKTOP);
  await signInWithLink(page, manager.email);
  await openTemplateNamed(page, "house_rules");
  await expect(bar(page)).toContainText("Updated by Op");
  await pickLanguage(page, "French");
  await mouseClick(page, bar(page).getByRole("button", { name: "Compare" }));
  const compare = page.getByRole("dialog", { name: "Compare with Op's update" });
  const update = compare.getByRole("region", { name: "Op's update" });
  const own = compare.getByRole("region", { name: "Your version" });
  // Both sides in French: the subject is the same, the greeting is what differs.
  await expect(update.locator("dd").first()).toHaveText("Règlement intérieur");
  await expect(own.locator("dd").first()).toHaveText("Règlement intérieur");
  await expect(update.frameLocator("iframe").locator("[data-changed]")).toHaveText(
    "Bienvenue parmi nous",
  );
  await expect(own.frameLocator("iframe").locator("[data-changed]")).toHaveText(
    "Bienvenue chez nous",
  );

  // In English the two read the same: the update changed the French alone.
  await mouseClick(page, compare.getByRole("button", { name: "Close" }));
  await pickLanguage(page, "English");
  await mouseClick(page, bar(page).getByRole("button", { name: "Compare" }));
  await expect(update.frameLocator("iframe").getByText("Welcome to the house")).toBeVisible();
  await expect(own.frameLocator("iframe").getByText("Welcome to the house")).toBeVisible();
  await expect(update.frameLocator("iframe").locator("[data-changed]")).toHaveCount(0);
  await expect(own.frameLocator("iframe").locator("[data-changed]")).toHaveCount(0);
});

test("a copy made the workspace's own before the Account wrote French has French too: in English there until the workspace writes it", async ({
  page,
}) => {
  // The Account's email is in English alone, and so is Harbor Lodge's copy.
  const { email, manager, copy, publish, french } = await seedCopy({});
  await page.setViewportSize(DESKTOP);
  await signInWithLink(page, manager.email);
  await openTemplateNamed(page, "house_rules");
  await expect(languageButton(page)).toHaveCount(0);
  // The Manager changes an unlocked English text: the copy is this workspace's own version.
  await mouseClick(page, body(page).getByText("Welcome to the house"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Welcome to Harbor Lodge");
  await makeItOurs(page);
  await expect(bar(page)).toContainText("Your version");
  await expect.poll(async () => (await copy())?.mode).toBe("own");
  await page.keyboard.press("Escape");

  // Then the Account writes its email in French, and publishes: an own version gets no text.
  for (const [slot, value] of Object.entries(FRENCH)) {
    await asPerson(email.owner, "", "PUT", `${email.path}/texts/${slot}/fr`, { value });
  }
  await publish();
  expect((await copy())?.languages).toEqual(["fr"]);
  expect(await french("subject")).toBeUndefined();

  // French is the email's language here too, with nothing written in it yet.
  await page.reload();
  await expect(body(page)).toContainText("Welcome to Harbor Lodge");
  await expect(languageButton(page)).toHaveText(/English/);
  await pickLanguage(page, "French");
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await expect(subjectOf(page)).toHaveText("");
  await expect(subjectOf(page).locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "House rules",
  );
  // The text and the button read in English, marked, and the subject is counted with them.
  await expect(body(page)).toContainText("Welcome to Harbor Lodge");
  await expect(marks(page)).toHaveCount(2);
  await expect(await languageRow(page, "French")).toContainText("3 texts still in English");
  // Still the Account's language: not added to here, and not removed.
  const menu = await openLanguageMenu(page);
  const add = menu.getByRole("menuitem", { name: "Add a language…" });
  await expect(add).toBeDisabled();
  await expect(add).toContainText("Op writes this email's languages.");
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The workspace writes its own French, with the mouse and keys.
  await mouseClick(page, body(page).getByText("Welcome to Harbor Lodge"));
  await expect(body(page).getByRole("textbox", { name: "Text" })).toBeFocused();
  await page.keyboard.type("Bienvenue à Harbor Lodge");
  await expect
    .poll(async () => (await french("el_hello.text")) ?? "")
    .toContain("Bienvenue à Harbor Lodge");
  await page.keyboard.press("Escape");
  await expect(marks(page)).toHaveCount(1);
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
  await page.keyboard.press("Escape");
  // In English it's as the Manager left it.
  await pickLanguage(page, "English");
  await expect(body(page)).toContainText("Welcome to Harbor Lodge");
  await expect(body(page)).not.toContainText("Bienvenue");
});

test("on a workspace's own version, once the Account has removed French, “Remove French…” is offered and clears the French left there", async ({
  page,
}) => {
  const { email, harbor, manager, copy, publish, french } = await seedCopy();
  // Harbor Lodge made the French greeting its own: its copy is its own version from here.
  await asPerson(email.owner, harbor, "PUT", "/v1/templates/house_rules/slots/el_hello.text/fr", {
    value: "<p>Bienvenue chez nous</p>",
  });
  // The Account takes French out of its email, and publishes.
  await asPerson(email.owner, "", "DELETE", `${email.path}/languages/fr`);
  await publish();
  expect((await copy())?.languages).toEqual([]);
  expect((await copy())?.mode).toBe("own");
  // The own version keeps the unlocked French it had: the Account's subject, its own greeting.
  expect(await french("subject")).toBe(FRENCH.subject);
  expect(await french("el_hello.text")).toContain("chez nous");

  await page.setViewportSize(DESKTOP);
  await signInWithLink(page, manager.email);
  await openTemplateNamed(page, "house_rules");
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  await expect(body(page)).toContainText("Bienvenue chez nous");

  // French is the workspace's to remove now, after asking.
  const menu = await openLanguageMenu(page);
  await mouseClick(page, menu.getByRole("menuitem", { name: "Remove French…" }));
  const asking = page.getByRole("dialog", { name: "Remove French from this email?" });
  await mouseClick(page, asking.getByRole("button", { name: "Remove French" }));
  await expect(asking).toBeHidden();
  // Back in English, with no other language left: no switcher, and no French text stored.
  await expect(page).not.toHaveURL(/language=/);
  await expect(subjectOf(page)).toHaveText("House rules");
  await expect(body(page)).toContainText("Welcome to the house");
  await expect(languageButton(page)).toHaveCount(0);
  expect(await french("subject")).toBeUndefined();
  expect(await french("el_hello.text")).toBeUndefined();
});

test("“Remove French…” on a common email names the workspaces that keep their French: those with their own version", async ({
  page,
}) => {
  const { email, harbor } = await seedCopy();
  // Harbor Lodge made the French greeting its own; Maple Court uses the email as it is.
  await asPerson(email.owner, harbor, "PUT", "/v1/templates/house_rules/slots/el_hello.text/fr", {
    value: "<p>Bienvenue chez nous</p>",
  });
  await openCommon(page, email);
  await expect(page.getByText("1 has its own version")).toBeVisible();
  await pickLanguage(page, "French");
  const menu = await openLanguageMenu(page);
  await mouseClick(page, menu.getByRole("menuitem", { name: "Remove French…" }));
  const asking = page.getByRole("dialog", { name: "Remove French from this email?" });
  await expect(asking).toContainText("Recipients in French get the English");
  await expect(asking).toContainText(
    "Harbor Lodge made its own version, which keeps the French text it has.",
  );
  await expect(asking).not.toContainText("Maple Court");
  // What it keeps, and who removes that, a click away.
  await mouseClick(page, asking.getByRole("button", { name: "About own versions" }));
  await expect(page.getByRole("tooltip")).toContainText(
    "An own version keeps its French text, except in blocks you locked",
  );
  await shot(page, "common-languages-remove-own-versions");
});

test("Compare on a copy whose own version can't be shown says why in the editor's words, never as the compiler does", async ({
  page,
}) => {
  const { email, harbor, manager, copy, publish } = await seedCopy();
  // Only the API can get here: Harbor Lodge wrote a preview text in French that English lacks.
  await asPerson(email.owner, harbor, "PUT", "/v1/templates/house_rules/slots/preheader/fr", {
    value: "À bientôt",
  });
  await asPerson(email.owner, "", "PUT", `${email.path}/texts/el_hello.text/fr`, {
    value: "<p>Bienvenue parmi nous</p>",
  });
  await publish();
  expect((await copy())?.updated).toBe(true);

  await page.setViewportSize(DESKTOP);
  await signInWithLink(page, manager.email);
  await openTemplateNamed(page, "house_rules");
  await expect(bar(page)).toContainText("Updated by Op");
  await mouseClick(page, bar(page).getByRole("button", { name: "Compare" }));
  const compare = page.getByRole("dialog", { name: "Compare with Op's update" });
  await expect(compare.getByRole("region", { name: "Your version" })).toContainText(
    "Can't show it: The preview text is written in French and not in English. Write the English, or remove the French.",
  );
  await expect(compare).not.toContainText(/en-US|Slot|\(written in/);
  // The Account's update is shown beside it all the same.
  await expect(
    compare
      .getByRole("region", { name: "Op's update" })
      .frameLocator("iframe")
      .getByText("Welcome to the house"),
  ).toBeVisible();
});
