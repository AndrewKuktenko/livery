import { expect, test, type Page } from "@playwright/test";
import {
  body,
  openDesigner,
  paletteItem,
  properties,
  saved,
  seedDesign,
  selectBlock,
} from "./designer-kit.ts";
import {
  asPerson,
  mailTo,
  openEmailPublish,
  type SeededPerson,
  seedPerson,
  signIn,
} from "./seed.ts";
import {
  addLanguage,
  backToCanvas,
  changesItem,
  languageButton,
  languageRow,
  mouseClick,
  openEmailMenu,
  openFromHeader,
  openTemplateNamed,
  pickLanguage,
  showDeveloperDetails,
  showSentEmail,
} from "./ui.ts";

/**
 * An email in several languages (docs/adr/0119): English is the base, a language is added from
 * the email's ⋯ menu, and an email with one language shows no language control at all.
 */

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

/** Any word of a language or its control: an email with one language shows none. */
const LANGUAGE_WORDS = /\b(English|French|Language|languages?|translat\w*|locale)\b/i;

async function seedStayline(): Promise<{ person: SeededPerson; workspace: string }> {
  const person = await seedPerson({ Stayline: booking });
  const workspace = person.workspaces.Stayline!;
  await asPerson(person, workspace, "PUT", "/v1/theme/senderName", { value: "Stayline" });
  return { person, workspace };
}

/** The email's texts as the API has them, drafts included: locale → Slot → value. */
async function storedTexts(
  person: SeededPerson,
  workspace: string,
): Promise<Record<string, Record<string, { value: string; locale: string }>>> {
  const response = await asPerson(
    person,
    workspace,
    "GET",
    "/v1/templates/booking.confirmed/slots",
  );
  return ((await response.json()) as { locales: never }).locales;
}

const subjectOf = (page: Page) => page.getByLabel("Subject", { exact: true });

test("a language is added from the email's ⋯ menu and written beside the English, which stays as it was", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");

  // One language: no control, and no word of one.
  await expect(subjectOf(page)).toHaveText("Your booking");
  await expect(languageButton(page)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(LANGUAGE_WORDS);

  // Found by part of its name, and added: the email opens in it, and the address says so.
  await addLanguage(page, "fren", "French");
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await expect(languageButton(page)).toHaveText(/French/);

  // Nothing written in French yet: the subject shows the English as what it falls back to.
  await expect(subjectOf(page)).toHaveText("");
  await expect(subjectOf(page).locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "Your booking",
  );

  await mouseClick(page, subjectOf(page));
  await page.keyboard.type("Votre réservation");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const stored = await storedTexts(person, workspace);
  expect(stored.fr?.subject).toMatchObject({ value: "Votre réservation", locale: "fr" });
  expect(stored["en-US"]?.subject?.value).toBe("Your booking");

  // A reload opens the same language, with what was written.
  await page.reload();
  await expect(subjectOf(page)).toHaveText("Votre réservation");
  await expect(languageButton(page)).toHaveText(/French/);

  // English is the address without a language, and its subject is untouched.
  await pickLanguage(page, "English");
  await expect(page).not.toHaveURL(/language=/);
  await expect(subjectOf(page)).toHaveText("Your booking");
  // French stays offered: the email has text in it.
  await expect(languageButton(page)).toHaveText(/English/);
});

test("a language added and left without a word leaves nothing behind", async ({ page }) => {
  const { person, workspace } = await seedStayline();
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await addLanguage(page, "german", "German");
  await expect(languageButton(page)).toHaveText(/German/);

  await pickLanguage(page, "English");
  await expect(languageButton(page)).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(LANGUAGE_WORDS);
  expect(Object.keys(await storedTexts(person, workspace))).toEqual(["en-US"]);
});

test("a language's code in the address that isn't one opens the English", async ({ page }) => {
  const { person } = await seedStayline();
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await page.goto(`${page.url().split("?")[0]!}?language=French`);
  await expect(subjectOf(page)).toHaveText("Your booking");
  await expect(languageButton(page)).toHaveCount(0);
  await openEmailMenu(page);
  await expect(page.getByRole("menuitem", { name: "Add a language…" })).toBeVisible();
});

test("a text English doesn't have can't be started in another language: English comes first", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await addLanguage(page, "fren", "French");

  // No English preview text yet: the French one says so, and takes no typing.
  const preview = page.getByLabel("Preview text", { exact: true });
  await expect(preview).toHaveAttribute("contenteditable", "false");
  await mouseClick(page, page.getByRole("button", { name: "About Preview text" }));
  await expect(page.getByRole("tooltip")).toContainText(
    "Write the English preview text first: every other language falls back to it.",
  );

  // Written in English, it can be written in French.
  await pickLanguage(page, "English");
  await mouseClick(page, preview);
  await page.keyboard.type("See you soon");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  // French has nothing of its own yet, so it's offered from the email's ⋯ again.
  await addLanguage(page, "fren", "French");
  await expect(preview).toHaveAttribute("contenteditable", "true");
  await expect(preview.locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "See you soon",
  );
  await mouseClick(page, preview);
  await page.keyboard.type("À bientôt");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const stored = await storedTexts(person, workspace);
  expect(stored.fr?.preheader).toMatchObject({ value: "À bientôt", locale: "fr" });
  expect(stored["en-US"]?.preheader?.value).toBe("See you soon");
});

test("an image's description English doesn't have can't be started in another language either", async ({
  page,
}) => {
  const person = await seedDesign(
    [
      { id: "el_hello", type: "text" },
      { id: "el_photo", type: "image", src: "https://harbour.example/dawn.png" },
    ],
    { "el_hello.text": "<p>Welcome aboard</p>" },
  );
  const workspace = person.workspaces.Harbour!;
  const stored = async () =>
    (
      (await (
        await asPerson(person, workspace, "GET", "/v1/templates/booking.confirmed/slots")
      ).json()) as { locales: Record<string, Record<string, { value: string; locale: string }>> }
    ).locales;
  await openDesigner(page, person);
  await addLanguage(page, "fren", "French");
  await selectBlock(page, /^Image/);
  const description = properties(page).getByLabel("Image description", { exact: true });

  // No English description yet: the French one says so, and takes no typing.
  await expect(description).toHaveAttribute("readonly", "");
  await expect(description).toHaveAttribute("placeholder", "Write the English first");
  await mouseClick(page, description);
  await page.keyboard.type("Le port à l'aube");
  await expect(description).toHaveValue("");
  await mouseClick(page, properties(page).getByRole("button", { name: "About Image description" }));
  await expect(page.getByRole("tooltip")).toContainText(
    "Write the English image description first: every other language falls back to it.",
  );
  await page.keyboard.press("Escape");
  expect((await stored()).fr?.["el_photo.alt"]).toBeUndefined();

  // Written in English, it can be written in French, with the English shown faintly until then.
  await pickLanguage(page, "English");
  await selectBlock(page, /^Image/);
  await expect(description).not.toHaveAttribute("readonly");
  await expect(
    properties(page).getByRole("button", { name: "About Image description" }),
  ).toHaveCount(0);
  await mouseClick(page, description);
  await page.keyboard.type("The harbour at dawn");
  await expect
    .poll(async () => (await stored())["en-US"]?.["el_photo.alt"]?.value)
    .toBe("The harbour at dawn");
  // French has nothing of its own yet, so it's offered from the email's ⋯ again.
  await addLanguage(page, "fren", "French");
  await selectBlock(page, /^Image/);
  await expect(description).not.toHaveAttribute("readonly");
  await expect(description).toHaveAttribute("placeholder", "The harbour at dawn");
  await mouseClick(page, description);
  await page.keyboard.type("Le port à l'aube");
  await expect
    .poll(async () => (await stored()).fr?.["el_photo.alt"])
    .toMatchObject({ value: "Le port à l'aube", locale: "fr" });
  expect((await stored())["en-US"]?.["el_photo.alt"]?.value).toBe("The harbour at dawn");
});

const blocks = [
  { id: "el_hello", type: "text" },
  { id: "el_code", type: "text" },
  { id: "el_go", type: "button", url: "https://harbour.example/booking" },
];
const words = {
  "el_hello.text": "<p>Hello {{ firstName }}, see you soon</p>",
  // Only a field: it reads the same in every language, so it's never left to write.
  "el_code.text": "<p>{{ discount }}</p>",
  "el_go.label": "View booking",
};

/** The canvas's "In English" marks: one on each block whose words aren't written yet. */
const marks = (page: Page) => body(page).getByTestId("in-english");

test("in another language the canvas marks what is still in English, and the switcher counts it", async ({
  page,
}) => {
  const person = await seedDesign(blocks, words);
  const workspace = person.workspaces.Harbour!;
  await openDesigner(page, person);
  // English: nothing is marked, whatever the email has.
  await expect(body(page)).toContainText("see you soon");
  await expect(marks(page)).toHaveCount(0);

  await addLanguage(page, "fren", "French");
  // The text and the button, not the block that is only a field.
  await expect(marks(page)).toHaveCount(2);
  await expect(body(page)).toContainText("see you soon");
  // The subject too: three texts a French reader still gets in English.
  await expect(await languageRow(page, "French")).toContainText("3 texts still in English");
  await expect(await languageRow(page, "English")).not.toContainText("still in English");
  await page.keyboard.press("Escape");

  // Written on the canvas with the mouse and keys: French's own, and one fewer left.
  // A click on the text opens it to type: empty, with the English shown faintly behind.
  await mouseClick(page, body(page).getByText("see you soon"));
  const editing = body(page).getByRole("textbox", { name: "Text" });
  await expect(editing).toBeFocused();
  await expect(editing).toHaveText("");
  await page.keyboard.type("Bonjour, à bientôt");
  await saved(page);
  await page.keyboard.press("Escape");
  await expect(body(page)).toContainText("Bonjour, à bientôt");
  await expect(marks(page)).toHaveCount(1);
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
  await page.keyboard.press("Escape");
  const texts = (await (
    await asPerson(person, workspace, "GET", "/v1/templates/booking.confirmed/slots")
  ).json()) as { locales: Record<string, Record<string, { value: string; locale: string }>> };
  expect(texts.locales.fr?.["el_hello.text"]).toMatchObject({ locale: "fr" });
  expect(texts.locales.fr?.["el_hello.text"]?.value).toContain("Bonjour, à bientôt");
  expect(texts.locales["en-US"]?.["el_hello.text"]?.value).toBe(words["el_hello.text"]);
  // The button falls back: French readers get the English label, as the mark says.
  expect(texts.locales.fr?.["el_go.label"]).toMatchObject({
    value: "View booking",
    locale: "en-US",
  });

  // The sent email, in French: its own text, and the English where there's none.
  const sent = await showSentEmail(page);
  await expect(sent.locator("body")).toContainText("Bonjour, à bientôt");
  await expect(sent.locator("body")).toContainText("View booking");
  await backToCanvas(page);

  // A block added here starts with English's starting text, so French reads it as English.
  await mouseClick(page, paletteItem(page, "Text"));
  await saved(page);
  await expect(await languageRow(page, "French")).toContainText("3 texts still in English");
  await page.keyboard.press("Escape");
  const after = (await (
    await asPerson(person, workspace, "GET", "/v1/templates/booking.confirmed/slots")
  ).json()) as { locales: Record<string, Record<string, { value: string; locale: string }>> };
  const added = Object.entries(after.locales.fr ?? {}).filter(
    ([slot]) => slot.endsWith(".text") && !(slot in words),
  );
  expect(added.map(([, text]) => [text.value, text.locale])).toEqual([
    ["Write your text here.", "en-US"],
  ]);

  // Back in English: the English text, untouched, and no mark.
  await pickLanguage(page, "English");
  await expect(body(page)).toContainText("see you soon");
  await expect(body(page)).not.toContainText("Bonjour");
  await expect(marks(page)).toHaveCount(0);
});

test("a language's text is removed from the email after asking, and the English stays", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  for (const [slot, value] of [
    ["subject", "Votre réservation"],
    ["body", "<p>Bonjour {{ firstName }}</p>"],
  ]) {
    await asPerson(person, workspace, "PUT", `/v1/templates/booking.confirmed/slots/${slot}/fr`, {
      value,
    });
  }
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  // Written by an assistant or through the API, the language shows all the same.
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Votre réservation");

  await mouseClick(page, languageButton(page));
  await mouseClick(page, page.getByRole("menuitem", { name: "Remove French…" }));
  const asking = page.getByRole("dialog", { name: "Remove French from this email?" });
  await expect(asking).toContainText("Recipients in French get the English");
  // Cancelled: nothing changes.
  await mouseClick(page, asking.getByRole("button", { name: "Cancel" }));
  await expect(subjectOf(page)).toHaveText("Votre réservation");

  await mouseClick(page, languageButton(page));
  await mouseClick(page, page.getByRole("menuitem", { name: "Remove French…" }));
  await mouseClick(page, asking.getByRole("button", { name: "Remove French" }));
  await expect(asking).toBeHidden();
  // The email is back in English alone, with no language control.
  await expect(page).not.toHaveURL(/language=/);
  await expect(subjectOf(page)).toHaveText("Your booking");
  await expect(languageButton(page)).toHaveCount(0);
  expect(Object.keys(await storedTexts(person, workspace))).toEqual(["en-US"]);
});

test("English has no “Remove”, and a language with nothing written has none either", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/subject/fr", {
    value: "Votre réservation",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await mouseClick(page, languageButton(page));
  const menu = page.getByRole("menu", { name: "Language" });
  await expect(menu.getByRole("menuitem", { name: "Add a language…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await addLanguage(page, "german", "German");
  await mouseClick(page, languageButton(page));
  await expect(menu.getByRole("menuitem", { name: /^Remove/ })).toHaveCount(0);
});

test("a text that another language has and English lacks is said in plain words, not as a code", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  // Live first, so there's a live email to see the draft beside.
  expect((await asPerson(person, workspace, "POST", "/v1/publish", {})).status).toBe(201);
  // Only the API can get here: the editor writes the English first.
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/preheader/fr", {
    value: "À bientôt",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  // Publishing is held back, and says why in the editor's words, with the language's name.
  const review = await openEmailPublish(page, "Booking confirmed");
  const inWords =
    "The preview text is written in French and not in English. Write the English, or remove the French.";
  await expect(review).toContainText(inWords);
  await expect(review).not.toContainText(/en-US|Slot|locale|another language|\(written in/);

  // "See what changed" can't show the draft, and says why in the same words.
  await page.keyboard.press("Escape");
  await mouseClick(page, await changesItem(page, "See what changed"));
  const compare = page.getByRole("dialog", { name: "Your draft beside what recipients get now" });
  const draft = compare.getByRole("region", { name: "Your draft" });
  await expect(draft).toContainText(`Can't show it: ${inWords}`);
  await expect(draft).not.toContainText(/en-US|Slot|locale|\(written in/);
  await mouseClick(page, compare.getByRole("button", { name: "Done" }));

  // Several languages have it: each is named.
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/preheader/de", {
    value: "Bis bald",
  });
  await page.reload();
  await expect(await openEmailPublish(page, "Booking confirmed")).toContainText(
    "The preview text is written in French and German and not in English. Write the English, or remove the French and German.",
  );
});

test("the plain text in another language says whose it is and why it isn't written there", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  const slot = "/v1/templates/booking.confirmed/slots";
  await asPerson(person, workspace, "PUT", `${slot}/subject/fr`, { value: "Votre réservation" });
  // English has one written by hand. French has none: its readers get the one made from the
  // design, never the English one beside their French email.
  await asPerson(person, workspace, "PUT", `${slot}/plainText/en-US`, {
    value: "Hi {{ firstName }}, written by hand",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await pickLanguage(page, "French");
  const plain = page.locator("details", {
    has: page.getByRole("heading", { name: "Plain text" }),
  });
  const about = plain.getByRole("button", { name: "About Plain text" });
  const tip = page.getByRole("tooltip");
  await mouseClick(page, plain.getByRole("heading", { name: "Plain text" }));
  await expect(plain.locator("summary")).toContainText("Made from your design");
  const made = plain.getByLabel("Plain text made from your design");
  await expect(made).toContainText("Hi Ada");
  await expect(made).not.toContainText("written by hand");
  await expect(plain.getByRole("textbox")).toHaveCount(0);
  await expect(plain.getByRole("button", { name: "Write my own" })).toHaveCount(0);
  await mouseClick(page, about);
  await expect(tip).toContainText(
    "In French it's made from your design each time you publish. One you write yourself is for English readers only.",
  );
  await page.keyboard.press("Escape");
  await showDeveloperDetails(page);

  // French has one of its own, as the API allows: shown, and why it isn't changed here.
  await asPerson(person, workspace, "PUT", `${slot}/plainText/en-US`, { value: "Hi, by hand" });
  await asPerson(person, workspace, "PUT", `${slot}/plainText/fr`, { value: "Bonjour, à la main" });
  await page.reload();
  await expect(plain.locator("summary")).toContainText("Written in French");
  await mouseClick(page, plain.getByRole("heading", { name: "Plain text" }));
  const written = plain.getByRole("textbox", { name: "Plain text" });
  await expect(written).toHaveValue("Bonjour, à la main");
  await expect(written).toHaveAttribute("readonly", "");
  await mouseClick(page, about);
  await expect(tip).toContainText(
    "French has one of its own, written through the API or by an assistant. In the editor it's written in English only.",
  );
});

test("a problem in another language's text names the language, never its code", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/subject/fr", {
    value: "Réservation {{ reference }}",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const review = await openEmailPublish(page, "Booking confirmed");
  await expect(review).toContainText(/French: .*reference/);
  await expect(review).not.toContainText(/\(fr\)|en-US|Slot|locale/);
});

const text = (id: string) => ({ id, type: "text" });

/** A person whose email keeps a "Footer" Saved section in sync; gives the section's ID too. */
async function seedSyncedFooter(texts: Record<string, string>) {
  const person = await seedDesign([text("el_hello")], { "el_hello.text": "<p>Welcome aboard</p>" });
  const workspace = person.workspaces.Harbour!;
  const made = await asPerson(person, workspace, "POST", "/v1/sections", {
    name: "Footer",
    content: {
      design: { version: 1, elements: [text("el_footer")] },
      texts: { "el_footer.text": texts },
    },
  });
  const { id } = (await made.json()) as { id: string };
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/body-design", {
    design: {
      version: 1,
      elements: [text("el_hello"), { id: "el_sync", type: "synced", sectionId: id }],
    },
  });
  return { person, workspace, id };
}

test("a Saved section is written in another language on its own page", async ({ page }) => {
  const { person, workspace, id } = await seedSyncedFooter({
    "en-US": "<p>Harbour Hotel, Quay Street</p>",
  });
  await page.setViewportSize({ width: 1280, height: 1400 });
  await signIn(page, person);
  await page.goto(`/w/${workspace}/sections/${id}`);
  await expect(body(page)).toContainText("Harbour Hotel, Quay Street");
  // One language: nothing about languages but the way to add one, in its ⋯.
  await expect(languageButton(page)).toHaveCount(0);

  await mouseClick(page, page.getByRole("button", { name: "More for this section" }));
  await mouseClick(page, page.getByRole("menuitem", { name: "Add a language…" }));
  const dialog = page.getByRole("dialog", { name: "Add a language" });
  await dialog.getByLabel("Find a language").fill("fren");
  await mouseClick(page, dialog.getByRole("option", { name: "French", exact: true }));
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await expect(languageButton(page)).toHaveText(/French/);
  await expect(marks(page)).toHaveCount(1);

  await mouseClick(page, body(page).getByText("Harbour Hotel, Quay Street"));
  const editing = body(page).getByRole("textbox", { name: "Text" });
  await expect(editing).toBeFocused();
  await page.keyboard.type("Hôtel du Port, rue du Quai");
  await saved(page);
  const read = await asPerson(person, workspace, "GET", "/v1/sections");
  const { sections } = (await read.json()) as {
    sections: { id: string; content: { texts: Record<string, Record<string, string>> } }[];
  };
  const stored = sections.find((section) => section.id === id)?.content.texts["el_footer.text"];
  expect(stored?.fr).toContain("Hôtel du Port, rue du Quai");
  expect(stored?.["en-US"]).toBe("<p>Harbour Hotel, Quay Street</p>");
});

test("an email whose synced section has French shows it: its own text in English, the section's in French", async ({
  page,
}) => {
  const { person } = await seedSyncedFooter({
    "en-US": "<p>Harbour Hotel, Quay Street</p>",
    fr: "<p>Hôtel du Port, rue du Quai</p>",
  });
  await openDesigner(page, person);
  // The email has no French of its own, yet French readers get that footer: it's offered.
  await pickLanguage(page, "French");
  await expect(body(page)).toContainText("Welcome aboard");
  await expect(body(page)).toContainText("Hôtel du Port, rue du Quai");
  // Its own text is what's left to write; the section isn't written here.
  await expect(marks(page)).toHaveCount(1);
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
  // Nothing of the email's own is in French, so there's nothing of it to remove.
  await expect(
    page.getByRole("menu", { name: "Language" }).getByRole("menuitem", { name: /^Remove/ }),
  ).toHaveCount(0);
});

/** Opens Send from the email's header, and gives its dialog. */
async function openSend(page: Page) {
  const dialog = page.getByRole("dialog", { name: /^Send “/ });
  await openFromHeader(page, page.getByRole("button", { name: "Send", exact: true }), dialog);
  return dialog;
}

test("Send offers the language of a synced section that is published, as recipients get it", async ({
  page,
}) => {
  const { person, workspace } = await seedSyncedFooter({
    "en-US": "<p>Harbour Hotel, Quay Street</p>",
    fr: "<p>Hôtel du Port, rue du Quai</p>",
  });
  await asPerson(person, workspace, "PUT", "/v1/theme/senderName", { value: "Harbour" });
  expect((await asPerson(person, workspace, "POST", "/v1/publish", {})).status).toBe(201);
  await openDesigner(page, person);
  const language = (await openSend(page)).getByLabel("Language", { exact: true });
  await expect(language.getByRole("option", { name: "French", exact: true })).toBeEnabled();
});

test("a copy of a common email can't take a language of its own, and says who writes them", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const workspace = owner.workspaces["Maple Court"]!;
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const path = `/v1/accounts/${accounts[0]!.accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", path, { name: "House rules", starter: "welcome" });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "POST", `${path}/${id}/publish`, {});
  await expect
    .poll(async () => {
      const read = await asPerson(owner, workspace, "GET", "/v1/templates");
      const { templates } = (await read.json()) as { templates: { key: string }[] };
      return templates.map((template) => template.key);
    })
    .toContain("house_rules");
  await signIn(page, owner);
  await openTemplateNamed(page, "house_rules");
  await openEmailMenu(page);
  const item = page.getByRole("menuitem", { name: "Add a language…" });
  await expect(item).toBeDisabled();
  // The Account writes a common email's languages (docs/adr/0122), and is named.
  await expect(item).toContainText("Op writes this email's languages.");
});

test("a copy with a language its Account didn't write shows it, and going back to theirs says that text goes, not the Account's French", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const workspace = owner.workspaces["Maple Court"]!;
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const path = `/v1/accounts/${accounts[0]!.accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", path, { name: "House rules", starter: "welcome" });
  const { id } = (await made.json()) as { id: string };
  // The Account wrote it in French too: every copy has that.
  await asPerson(owner, "", "PUT", `${path}/${id}/texts/subject/fr`, {
    value: "Règlement intérieur",
  });
  await asPerson(owner, "", "POST", `${path}/${id}/publish`, {});
  await expect
    .poll(async () => {
      const read = await asPerson(owner, workspace, "GET", "/v1/templates");
      const { templates } = (await read.json()) as { templates: { key: string }[] };
      return templates.map((template) => template.key);
    })
    .toContain("house_rules");
  // German written through the API, as an assistant would: the copy is the Workspace's own from
  // here, in a language its Account's email doesn't have.
  const german = await asPerson(
    owner,
    workspace,
    "PUT",
    "/v1/templates/house_rules/slots/subject/de",
    {
      value: "Hausordnung",
    },
  );
  expect(german.status).toBe(200);
  await signIn(page, owner);
  await openTemplateNamed(page, "house_rules");
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  await pickLanguage(page, "German");
  await expect(subjectOf(page)).toHaveText("Hausordnung");

  // Its own text made the copy this workspace's own version; going back is offered. What goes
  // is the German: the French is the Account's, and comes back with its email.
  await mouseClick(page, page.getByRole("button", { name: /^Go back to .*email$/ }));
  const asking = page.getByRole("dialog", { name: /Go back to .*email\?|Use their version\?/ });
  await expect(asking).toContainText(
    "Its German text goes too: Op's email isn't written in German.",
  );
  await expect(asking).not.toContainText("French");
});

test("part of a language's name and Enter adds that language, never a code nobody reads", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await openEmailMenu(page);
  await mouseClick(page, page.getByRole("menuitem", { name: "Add a language…" }));
  const dialog = page.getByRole("dialog", { name: "Add a language" });
  // "fre" is also an old code for French: it's French that's offered, once, and Enter takes it.
  await dialog.getByLabel("Find a language").fill("fre");
  await expect(dialog.getByRole("option", { name: "French", exact: true })).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await mouseClick(page, subjectOf(page));
  await page.keyboard.type("Votre réservation");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  expect(Object.keys(await storedTexts(person, workspace)).toSorted()).toEqual(["en-US", "fr"]);

  // A code that names no language, or English again, opens the English.
  for (const code of ["fre", "en", "zzz"]) {
    await page.goto(`${page.url().split("?")[0]!}?language=${code}`);
    await expect(subjectOf(page)).toHaveText("Your booking");
  }
});

test("a problem in French is listed once, and its row opens the email in French", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  const long = "A subject so long that inboxes cut it off well before its end ".repeat(2).trim();
  // English's subject is long too, and French has one of its own with the same fault.
  for (const [locale, value] of [
    ["en-US", long],
    ["fr", `${long} (français)`],
  ]) {
    await asPerson(
      person,
      workspace,
      "PUT",
      `/v1/templates/booking.confirmed/slots/subject/${locale}`,
      { value },
    );
  }
  // German has no subject of its own: it inherits English's, whose fault is English's alone.
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/body/de", {
    value: "<p>Hallo {{ firstName }}</p>",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const review = await openEmailPublish(page, "Booking confirmed");
  const rows = review.getByRole("link").filter({ hasText: /subject is \d+ characters/i });
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: /^French: / })).toHaveCount(1);
  await expect(review).not.toContainText("German:");
  await mouseClick(page, rows.filter({ hasText: /^French: / }));
  await expect(page).toHaveURL(/[?&]language=fr(&|$)/);
  await expect(languageButton(page)).toHaveText(/French/);
});

test("“Edit section” from an email open in French opens the section in French, and the way back keeps it", async ({
  page,
}) => {
  const { person } = await seedSyncedFooter({ "en-US": "<p>Harbour Hotel, Quay Street</p>" });
  await openDesigner(page, person);
  await addLanguage(page, "fren", "French");
  await mouseClick(page, body(page).getByText("Harbour Hotel, Quay Street"));
  await mouseClick(page, page.getByRole("button", { name: "Edit section" }));
  await expect(page).toHaveURL(/\/sections\/.*[?&]language=fr(&|$)/);
  // In French, the section says which language is being written: its English isn't typed over.
  await expect(languageButton(page)).toHaveText(/French/);
  await mouseClick(page, page.getByRole("link", { name: /Back to/ }));
  await expect(page).toHaveURL(/\/templates\/.*[?&]language=fr(&|$)/);
});

test("a regional language shows its language's text, and only what neither has is still in English", async ({
  page,
}) => {
  const person = await seedDesign(blocks, words);
  const workspace = person.workspaces.Harbour!;
  const slots = "/v1/templates/booking.confirmed/slots";
  const stored = async () =>
    (
      (await (await asPerson(person, workspace, "GET", slots)).json()) as {
        locales: Record<string, Record<string, { value: string; locale: string }>>;
      }
    ).locales;
  // French has the subject and the text, not the button; nothing is written for Canada.
  await asPerson(person, workspace, "PUT", `${slots}/subject/fr`, {
    value: "Votre réservation est confirmée",
  });
  await asPerson(person, workspace, "PUT", `${slots}/el_hello.text/fr`, {
    value: "<p>Bonjour {{ firstName }}, à bientôt</p>",
  });
  await openDesigner(page, person);
  await addLanguage(page, "canada", "French (Canada)");
  await expect(page).toHaveURL(/[?&]language=fr-CA(&|$)/);
  await expect(languageButton(page)).toHaveText(/French \(Canada\)/);

  // French (Canada) falls back to French before English: its readers get the French.
  await expect(body(page)).toContainText("à bientôt");
  await expect(body(page)).not.toContainText("see you soon");
  await expect(subjectOf(page)).toHaveText("");
  await expect(subjectOf(page).locator("[data-placeholder]")).toHaveAttribute(
    "data-placeholder",
    "Votre réservation est confirmée",
  );
  // Only the button, which French lacks too, is marked and counted, for either of them.
  await expect(marks(page)).toHaveCount(1);
  await expect(body(page).locator("li", { has: page.getByTestId("in-english") })).toContainText(
    "View booking",
  );
  await expect(await languageRow(page, "French \\(Canada\\)")).toContainText(
    "1 text still in English",
  );
  await expect(await languageRow(page, "French(?! \\()")).toContainText("1 text still in English");
  await page.keyboard.press("Escape");

  // Written for Canada, the text is Canada's own: French keeps its own.
  await mouseClick(page, body(page).getByText("à bientôt"));
  const editing = body(page).getByRole("textbox", { name: "Text" });
  await expect(editing).toBeFocused();
  await expect(editing).toHaveText("");
  await page.keyboard.type("Bonjour, à tantôt");
  await expect
    .poll(async () => (await stored())["fr-CA"]?.["el_hello.text"]?.value ?? "")
    .toContain("Bonjour, à tantôt");
  await page.keyboard.press("Escape");
  const texts = await stored();
  expect(texts["fr-CA"]?.["el_hello.text"]?.locale).toBe("fr-CA");
  expect(texts.fr?.["el_hello.text"]?.value).toBe("<p>Bonjour {{ firstName }}, à bientôt</p>");
  // What Canada lacks comes from French, and what French lacks from English.
  expect(texts["fr-CA"]?.subject).toMatchObject({
    value: "Votre réservation est confirmée",
    locale: "fr",
  });
  expect(texts["fr-CA"]?.["el_go.label"]).toMatchObject({ value: "View booking", locale: "en-US" });
  await expect(marks(page)).toHaveCount(1);

  // The sent email, in French (Canada): its own text, and the English button.
  const sent = await showSentEmail(page);
  await expect(sent.locator("body")).toContainText("Bonjour, à tantôt");
  await expect(sent.locator("body")).toContainText("View booking");
});

test("a Locked block of a common email is the Account's words in each language: its French where the Account wrote one, else its English, never marked, counted or written here", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking });
  const workspace = owner.workspaces["Maple Court"]!;
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const path = `/v1/accounts/${accounts[0]!.accountId}/common-templates`;
  const made = await asPerson(owner, "", "POST", path, { name: "House rules", starter: "blank" });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "PUT", `${path}/${id}/design`, {
    design: {
      version: 1,
      elements: [text("el_intro"), text("el_legal"), text("el_terms"), text("el_close")],
    },
  });
  for (const [element, value] of [
    ["el_intro", "Welcome to the house"],
    ["el_legal", "Legal small print"],
    ["el_terms", "Terms apply"],
    ["el_close", "See you soon"],
  ]) {
    await asPerson(owner, "", "PUT", `${path}/${id}/texts/${element}.text`, { value });
  }
  await asPerson(owner, "", "PUT", `${path}/${id}/texts/subject`, { value: "House rules" });
  await asPerson(owner, "", "PUT", `${path}/${id}/locks/el_legal`);
  await asPerson(owner, "", "PUT", `${path}/${id}/locks/el_terms`);
  // The Account wrote the subject and one of its two Locked blocks in French (docs/adr/0122).
  await asPerson(owner, "", "PUT", `${path}/${id}/texts/subject/fr`, {
    value: "Règlement intérieur",
  });
  await asPerson(owner, "", "PUT", `${path}/${id}/texts/el_legal.text/fr`, {
    value: "Mentions légales",
  });
  await asPerson(owner, "", "POST", `${path}/${id}/publish`, {});
  await expect
    .poll(async () => {
      const read = await asPerson(owner, workspace, "GET", "/v1/templates");
      const { templates } = (await read.json()) as {
        templates: { key: string; common: { locked: string[] } | null }[];
      };
      return templates.find((template) => template.key === "house_rules")?.common?.locked ?? [];
    })
    .toEqual(["el_legal", "el_terms"]);
  // A Locked block's text is the Account's in every language: the API takes none for it here.
  const slots = "/v1/templates/house_rules/slots";
  await expect(
    asPerson(owner, workspace, "PUT", `${slots}/el_legal.text/fr`, { value: "<p>Mentions</p>" }),
  ).rejects.toThrow(/locked/);

  await page.setViewportSize({ width: 1280, height: 1400 });
  await signIn(page, owner);
  await openTemplateNamed(page, "house_rules");
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Règlement intérieur");
  // One Locked block reads in the Account's French, the other in its English: what French
  // readers get.
  const written = body(page).locator("li", { hasText: "Mentions légales" });
  const unwritten = body(page).locator("li", { hasText: "Terms apply" });
  await expect(written).toBeVisible();
  await expect(unwritten).toBeVisible();
  await expect(body(page)).not.toContainText("Legal small print");
  // Left to write are the two texts that aren't Locked: a Locked block isn't marked or counted,
  // in English or not.
  await expect(marks(page)).toHaveCount(2);
  await expect(written.getByTestId("in-english")).toHaveCount(0);
  await expect(unwritten.getByTestId("in-english")).toHaveCount(0);
  await expect(await languageRow(page, "French")).toContainText("2 texts still in English");
  await page.keyboard.press("Escape");

  // A click on either selects it and opens nothing to type in.
  for (const theirs of ["Mentions légales", "Terms apply"]) {
    await mouseClick(page, body(page).getByText(theirs));
    await expect(body(page).getByRole("textbox")).toHaveCount(0);
    await expect(properties(page)).toContainText(/locked/i);
    await page.keyboard.type("Nos conditions");
    await expect(body(page)).toContainText(theirs);
    await expect(body(page)).not.toContainText("Nos conditions");
  }

  // The sent email, in French: the Account's French in its Locked block, the English elsewhere.
  const sent = await showSentEmail(page);
  await expect(sent.locator("body")).toContainText("Mentions légales");
  await expect(sent.locator("body")).toContainText("Terms apply");
  await expect(sent.locator("body")).toContainText("Welcome to the house");
  await expect(sent.locator("body")).not.toContainText("Legal small print");
});

test("Send test in another language sends that language's text, and the English where it has none", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  const slots = "/v1/templates/booking.confirmed/slots";
  await asPerson(person, workspace, "PUT", `${slots}/subject/fr`, { value: "Votre réservation" });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await pickLanguage(page, "French");
  await expect(subjectOf(page)).toHaveText("Votre réservation");

  const tests = async () =>
    (await mailTo(person.email)).filter((mail) => mail.subject.startsWith("[Test]"));
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  const sendTest = page.getByRole("main").getByRole("button", { name: "Send test" }).first();
  await openFromHeader(page, sendTest, dialog);
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${person.email}`);
  // The French subject, over the body French doesn't have: that goes out in English.
  expect((await tests()).map((mail) => mail.subject)).toEqual(["[Test] Votre réservation"]);
  expect((await tests())[0]?.text).toContain("Hi Ada");
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));

  // Back in English, the test is the English one.
  await pickLanguage(page, "English");
  await openFromHeader(page, sendTest, dialog);
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${person.email}`);
  expect((await tests()).map((mail) => mail.subject)).toEqual([
    "[Test] Votre réservation",
    "[Test] Your booking",
  ]);
});

/** What the API answers a preview it can't make, as the compiler words it. */
const AS_THE_COMPILER_SAYS =
  'Template "booking.confirmed" has no en-US value for Slot "preheader" (written in fr). Every Slot needs one: it is where every locale falls back to.';
const AS_THE_EDITOR_SAYS =
  "The preview text is written in French and not in English. Write the English, or remove the French.";

/** Refuses the previews `which` picks, with the compiler's message and no check beside it. */
async function refusePreviews(
  page: Page,
  which: (asked: { version?: number; live?: boolean }) => boolean,
): Promise<void> {
  await page.route(
    (url) => url.pathname === "/v1/preview",
    async (route) => {
      const asked = route.request().postDataJSON() as { version?: number; live?: boolean };
      if (!which(asked)) return route.continue();
      await route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "missing_default_locale", message: AS_THE_COMPILER_SAYS },
        }),
      });
    },
  );
}

test("a draft the Inbox view can't show says why in the editor's words, never as the compiler does", async ({
  page,
}) => {
  const { person } = await seedStayline();
  await signIn(page, person);
  await refusePreviews(page, (asked) => asked.version === undefined && asked.live !== true);
  await openTemplateNamed(page, "booking.confirmed");
  await mouseClick(
    page,
    page
      .getByRole("region", { name: "Email designer" })
      .getByRole("group", { name: "Preview width" })
      .getByRole("button", { name: "Inbox", exact: true }),
  );
  await expect(page.getByRole("main")).toContainText(
    `This draft can't be shown: ${AS_THE_EDITOR_SAYS}`,
  );
  await expect(page.getByRole("main")).not.toContainText(/en-US|Slot|\(written in/);
});

test("History's “then and now” says why an earlier publish can't be shown in the editor's words", async ({
  page,
}) => {
  const { person, workspace } = await seedStayline();
  expect((await asPerson(person, workspace, "POST", "/v1/publish", {})).status).toBe(201);
  await asPerson(person, workspace, "PUT", "/v1/templates/booking.confirmed/slots/subject/en-US", {
    value: "Your booking is confirmed",
  });
  expect((await asPerson(person, workspace, "POST", "/v1/publish", {})).status).toBe(201);
  await signIn(page, person);
  await refusePreviews(page, (asked) => asked.version !== undefined);
  await openTemplateNamed(page, "booking.confirmed");
  await mouseClick(page, await changesItem(page, "History"));
  const entries = page
    .getByRole("dialog", { name: /: history$/ })
    .getByRole("list", { name: "Publishes of this email" })
    .getByRole("listitem");
  await mouseClick(page, entries.last().getByRole("button", { name: "Compare" }));
  const compare = page.getByRole("dialog", { name: /: then and now$/ });
  await expect(compare.getByRole("region").first()).toContainText(
    `Can't show it: ${AS_THE_EDITOR_SAYS}`,
  );
  await expect(compare).not.toContainText(/en-US|Slot|\(written in/);
  // What recipients get now is shown beside it all the same.
  await expect(compare.getByRole("region", { name: "Live now" })).toContainText(
    "Your booking is confirmed",
  );
});
