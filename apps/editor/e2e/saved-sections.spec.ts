import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { openTemplateNamed } from "./ui.ts";

/**
 * Saved sections (docs/adr/0066): a footer saved as a section and kept in sync, put into a second
 * email from the palette, changed once on its own page and published, changes both emails. Driven
 * with the real mouse, as a manager does.
 */

const FOOTER = "Harbour Hotel, 1 Quay Street";
const NEW_FOOTER = "Harbour Hotel, 9 Pier Road";
const email = (template: string, words: string) => ({
  template,
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: `About ${template}`, body: `<p>${words}</p>` },
});

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.use({ viewport: { width: 1280, height: 1000 } });

async function seed(): Promise<SeededPerson> {
  const person = await seedPerson({ Harbour: email("welcome", "Welcome aboard.") });
  const workspace = person.workspaces.Harbour!;
  const booking = email("booking.confirmed", "Your room is booked.");
  await asPerson(person, workspace, "PUT", `/v1/templates/${booking.template}`, {
    schema: booking.schema,
    sample: booking.sample,
  });
  for (const [slot, value] of Object.entries(booking.slots)) {
    await asPerson(
      person,
      workspace,
      "PUT",
      `/v1/templates/${booking.template}/slots/${slot}/en-US`,
      {
        value,
      },
    );
  }
  await asPerson(person, workspace, "PUT", "/v1/theme/footer", { value: FOOTER });
  return person;
}

/**
 * Clicks `target` with the mouse: scrolled into view, and once nothing else (a sticky panel's
 * edge, a block moving as the page loads) is over the point clicked.
 */
async function mouseClick(_page: Page, target: Locator, shift = false): Promise<void> {
  await target.click(shift ? { modifiers: ["Shift"] } : undefined);
}

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

function body(page: Page) {
  return designer(page).getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page) {
  return designer(page).getByRole("region", { name: "Properties" });
}

function saved(page: Page) {
  return expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

/** The email the latest Version sends. */
async function liveHtml(person: SeededPerson, template: string): Promise<string> {
  const response = await asPerson(person, person.workspaces.Harbour!, "POST", "/v1/preview", {
    template,
    live: true,
  });
  return ((await response.json()) as { html?: string }).html ?? "";
}

/** The synced block on the canvas, by its section's name. */
function syncedBlock(page: Page, name: string): Locator {
  return body(page).getByRole("button", { name: `Section "${name}"`, exact: true });
}

test("a footer saved as a synced section and used in 2 emails: changed once, both change", async ({
  page,
}) => {
  const person = await seed();
  await signIn(page, person);

  // Welcome: the footer saved as a section, kept in sync here.
  await openTemplateNamed(page, "welcome");
  await mouseClick(page, body(page).getByRole("button", { name: `Text "${FOOTER}"`, exact: true }));
  await mouseClick(page, properties(page).getByRole("button", { name: /^Save .* as a section$/ }));
  const save = page.getByRole("dialog", { name: "Save as section" });
  await save.getByLabel("Name", { exact: true }).fill("My footer");
  const keep = save.getByRole("switch", { name: "Keep in sync" });
  await expect(keep).toHaveAttribute("aria-checked", "false");
  await mouseClick(page, keep);
  await expect(keep).toHaveAttribute("aria-checked", "true");
  await shot(page, "save-as-section");
  await mouseClick(page, save.getByRole("button", { name: "Save section" }));
  await expect(save).toBeHidden();
  await expect(syncedBlock(page, "My footer")).toContainText(FOOTER);
  await expect(syncedBlock(page, "My footer")).toContainText("Synced · used in 1 email");
  await saved(page);

  // Only this email holds it so far: Edit section opens its page without asking first.
  await mouseClick(page, properties(page).getByRole("button", { name: "Edit section" }));
  await expect(page.getByRole("heading", { level: 1, name: "My footer" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Booking confirmed: its own footer goes, and My footer comes from the palette, synced.
  await openTemplateNamed(page, "booking.confirmed");
  const ownFooter = body(page).getByRole("button", { name: `Text "${FOOTER}"`, exact: true });
  await mouseClick(page, ownFooter);
  // Its tools move up beside the formatting bar once the text's editor has loaded: Delete is
  // pressed once the bar shows, where they stay.
  await expect(designer(page).getByTestId("format-bar")).toBeVisible();
  await mouseClick(
    page,
    page.getByTestId("move-handles").getByRole("button", { name: `Delete Text "${FOOTER}"` }),
  );
  await expect(ownFooter).toHaveCount(0);
  await mouseClick(page, body(page).getByRole("button", { name: /^Text "Your room is booked/ }));
  await mouseClick(
    page,
    designer(page)
      .getByRole("region", { name: "Sections" })
      .getByRole("button", { name: "My footer" }),
  );
  const add = page.getByRole("dialog", { name: 'Add "My footer"' });
  await expect(add).toContainText(FOOTER);
  // Saved in sync with Welcome, it's added in sync too unless turned off.
  const sync = add.getByRole("switch", { name: "Keep in sync" });
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await shot(page, "add-section");
  await mouseClick(page, add.getByRole("button", { name: "Add section" }));
  await expect(syncedBlock(page, "My footer")).toContainText("Synced · used in 2 emails");
  await saved(page);
  await shot(page, "synced-block");

  // Editing it asks first, then opens the section's own page.
  await mouseClick(page, syncedBlock(page, "My footer"));
  await mouseClick(page, properties(page).getByRole("button", { name: "Edit section" }));
  const ask = page.getByRole("dialog", { name: "Update all 2 emails?" });
  await expect(ask.getByRole("list", { name: "Emails using it" })).toContainText("Welcome");
  await expect(ask.getByRole("list", { name: "Emails using it" })).toContainText(
    "Booking confirmed",
  );
  await shot(page, "update-all");
  await mouseClick(page, ask.getByRole("button", { name: "Edit all 2 emails" }));
  await expect(page.getByRole("heading", { level: 1, name: "My footer" })).toBeVisible();

  // The footer's text, changed on the canvas.
  const footer = body(page).getByRole("button", { name: `Text "${FOOTER}"`, exact: true });
  await mouseClick(page, footer);
  const editing = designer(page).locator('[role="textbox"][contenteditable="true"]');
  await expect(editing).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(NEW_FOOTER);
  await expect(editing).toHaveText(NEW_FOOTER);
  await saved(page);
  await page.keyboard.press("Escape");
  await shot(page, "section-page");

  // Its publish lists both emails and puts them live together.
  await mouseClick(page, publishButton(page));
  const dialog = page.getByRole("dialog", { name: "Publish My footer?" });
  const emails = dialog.getByRole("region", { name: "Emails this publishes" });
  await expect(emails).toContainText("These 2 emails go live with it");
  await expect(emails).toContainText("Welcome");
  await expect(emails).toContainText("Booking confirmed");
  await shot(page, "publish-section");
  await mouseClick(page, dialog.getByRole("button", { name: /^Publish/ }));
  await expect(dialog).toBeHidden();

  for (const template of ["welcome", "booking.confirmed"]) {
    await expect.poll(() => liveHtml(person, template)).toContain(NEW_FOOTER);
  }

  // Back in an email, the synced block shows the change.
  await openTemplateNamed(page, "welcome");
  await expect(syncedBlock(page, "My footer")).toContainText(NEW_FOOTER);

  // On a phone's width, the synced block and the section's page still read.
  await page.setViewportSize({ width: 390, height: 844 });
  await syncedBlock(page, "My footer").scrollIntoViewIfNeeded();
  await expect(syncedBlock(page, "My footer")).toContainText("Synced · used in 2 emails");
  await shot(page, "synced-block-phone");
  await mouseClick(page, syncedBlock(page, "My footer"));
  await mouseClick(page, properties(page).getByRole("button", { name: "Edit section" }));
  await mouseClick(
    page,
    page.getByRole("dialog", { name: "Update all 2 emails?" }).getByRole("button", {
      name: "Edit all 2 emails",
    }),
  );
  await expect(page.getByRole("heading", { level: 1, name: "My footer" })).toBeVisible();
  await expect(body(page)).toContainText(NEW_FOOTER);
  await shot(page, "section-page-phone");
});

test("Edit for this email only makes the synced footer the email's own copy", async ({ page }) => {
  const person = await seed();
  const workspace = person.workspaces.Harbour!;
  const created = await asPerson(person, workspace, "POST", "/v1/sections", {
    name: "My footer",
    content: {
      design: { version: 1, elements: [{ id: "el_footer", type: "text" }] },
      texts: { "el_footer.text": { "en-US": `<p>${FOOTER}</p>` } },
    },
  });
  const { id } = (await created.json()) as { id: string };
  await asPerson(person, workspace, "PUT", "/v1/templates/welcome/body-design", {
    design: {
      version: 1,
      elements: [
        { id: "el_hello", type: "text" },
        { id: "el_sync", type: "synced", sectionId: id },
      ],
    },
  });
  await asPerson(person, workspace, "PUT", "/v1/templates/welcome/slots/el_hello.text/en-US", {
    value: "<p>Welcome aboard.</p>",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");

  await mouseClick(page, syncedBlock(page, "My footer"));
  await mouseClick(
    page,
    properties(page).getByRole("button", { name: "Edit for this email only", exact: true }),
  );
  await expect(syncedBlock(page, "My footer")).toHaveCount(0);
  await expect(
    body(page).getByRole("listitem", { name: `Text "${FOOTER}"`, exact: true }),
  ).toBeVisible();
  await saved(page);
  const design = await asPerson(person, workspace, "GET", "/v1/templates/welcome/body-design");
  const { design: stored } = (await design.json()) as { design: { elements: { type: string }[] } };
  expect(stored.elements.map((element) => element.type)).toEqual(["text", "text"]);
});

test("Shift-click selects several blocks, which save as one section", async ({ page }) => {
  const person = await seed();
  await signIn(page, person);
  await openTemplateNamed(page, "welcome");

  await mouseClick(page, body(page).getByRole("button", { name: "Logo", exact: true }));
  const footer = body(page).getByRole("button", { name: `Text "${FOOTER}"`, exact: true });
  await mouseClick(page, footer, true);
  await expect(properties(page)).toContainText("3 blocks selected");
  await shot(page, "several-selected");
  await mouseClick(page, properties(page).getByRole("button", { name: "Save as section" }));
  const save = page.getByRole("dialog", { name: "Save as section" });
  await expect(save).toContainText("these 3 blocks");
  await save.getByLabel("Name", { exact: true }).fill("Whole email");
  await mouseClick(page, save.getByRole("button", { name: "Save section" }));
  await expect(
    designer(page).getByRole("region", { name: "Sections" }).getByRole("button", {
      name: "Whole email",
    }),
  ).toBeVisible();

  const listed = await asPerson(person, person.workspaces.Harbour!, "GET", "/v1/sections");
  const { sections } = (await listed.json()) as {
    sections: { name: string; content: { design: { elements: { type: string }[] } } }[];
  };
  expect(sections.map((section) => section.name)).toEqual(["Whole email"]);
  expect(sections[0]!.content.design.elements.map((element) => element.type)).toEqual([
    "logo",
    "text",
    "text",
  ]);
});
