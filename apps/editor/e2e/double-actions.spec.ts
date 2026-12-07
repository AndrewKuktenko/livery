import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { asPerson, mailTo, publishButton, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed, seeWhatChanged } from "./ui.ts";

/**
 * Nothing goes twice, and nothing goes unseen (the final review's T1-T3, T8, T9, K1 and I4): a
 * send, a publish, a new email, a saved section or a new key happens once, for what the person
 * saw, however they click, type or press Escape while it's on its way. Each request under test
 * is held on its way to the API, so what the page lets the person do meanwhile shows. Driven with
 * the real mouse and keyboard.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Welcome aboard", body: "<p>Hi {{ firstName }}</p>" },
};

/** A Workspace "Acme" whose Welcome is live. */
async function liveWelcome(): Promise<SeededPerson> {
  const owner = await seedPerson({ Acme: welcome });
  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/publish", {});
  return owner;
}

/** Holds each request `matching` sees until `release` is called. */
async function hold(page: Page, matching: string, method = "POST") {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let arrived!: () => void;
  const seen = new Promise<void>((resolve) => (arrived = resolve));
  await page.route(matching, async (route: Route) => {
    if (route.request().method() !== method) return route.fallback();
    arrived();
    await released;
    return route.continue();
  });
  return { seen, release };
}

async function openSend(page: Page): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: /^Send “/ });
  await expect(async () => {
    const button = page.getByRole("button", { name: "Send", exact: true });
    await button.scrollIntoViewIfNeeded();
    await mouseClick(page, button);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  return dialog;
}

const stamp = Date.now().toString(36);

/** Pastes `text` into `field` at once, as a paste does (`fill` types a long text slowly). */
async function paste(field: Locator, text: string): Promise<void> {
  await field.evaluate((element, value) => {
    // React reads a textarea's value through its prototype's setter: one edit, one input event.
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      element,
      value,
    );
    element.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
}

test("typing or choosing a file while a send is on its way neither changes it nor offers Send again", async ({
  page,
}) => {
  const owner = await liveWelcome();
  const ada = `ada-${stamp}@example.com`;
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const dialog = await openSend(page);
  const field = dialog.getByLabel("Who to send to", { exact: true });
  await mouseClick(page, field);
  await page.keyboard.type(ada);

  const sending = await hold(page, "**/v1/templates/welcome/send");
  await mouseClick(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await sending.seen;
  await expect(dialog.getByRole("button", { name: "Sending…" })).toBeDisabled();
  await mouseClick(page, field);
  await page.keyboard.type(", grace@example.com");
  await expect(field).toHaveValue(ada);
  await expect(dialog.getByRole("button", { name: "Choose a spreadsheet" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Sending…" })).toBeDisabled();

  sending.release();
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
  await expect.poll(async () => (await mailTo(ada)).length).toBe(1);
});

test("a send on its way can't be closed and opened again as a fresh dialog", async ({ page }) => {
  const owner = await liveWelcome();
  const grace = `grace-${stamp}@example.com`;
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const dialog = await openSend(page);
  await dialog.getByLabel("Who to send to", { exact: true }).fill(grace);

  const sending = await hold(page, "**/v1/templates/welcome/send");
  await mouseClick(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await sending.seen;
  await expect(dialog.getByRole("button", { name: "Sending…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  // A click on the backdrop, outside the dialog, doesn't close it either.
  await page.mouse.click(10, 10);
  await expect(dialog).toBeVisible();

  sending.release();
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));
  await expect(dialog).toBeHidden();
  expect(await mailTo(grace)).toHaveLength(1);
});

test("a huge file or paste of people is refused at once, and the dialog keeps up", async ({
  page,
}) => {
  const owner = await liveWelcome();
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const dialog = await openSend(page);

  // About 2 MB of rows: far more than one send's 50 people.
  const rows = Array.from({ length: 60_000 }, (_, i) => `guest${String(i)}@example.com,Guest`);
  await dialog.getByLabel("Spreadsheet of people to send to").setInputFiles({
    name: "everyone.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(["Email,First name", ...rows].join("\n")),
  });
  await expect(dialog.getByRole("alert")).toContainText("That file is too big to read here");
  await expect(dialog.getByRole("table", { name: "Who gets what" })).toHaveCount(0);

  const field = dialog.getByLabel("Who to send to", { exact: true });
  await paste(field, rows.slice(0, 12_000).join("\n"));
  await expect(dialog.getByRole("alert")).toContainText("That's too much to read here");
  await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  // Typing still answers at once.
  await field.fill("one@example.com");
  await expect(dialog.getByRole("button", { name: "Send to 1 person" })).toBeEnabled();
});

/** What recipients of Welcome get now: its live subject. */
async function liveSubject(owner: SeededPerson): Promise<string> {
  const response = await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/preview", {
    template: "welcome",
    live: true,
  });
  return ((await response.json()) as { subject: string }).subject;
}

test("a change saved elsewhere while the Publish review is open isn't published unseen", async ({
  page,
}) => {
  const owner = await liveWelcome();
  const workspaceId = owner.workspaces.Acme!;
  const subject = "/v1/templates/welcome/slots/subject/en-US";
  await asPerson(owner, workspaceId, "PUT", subject, { value: "Welcome, friend" });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  await page.waitForLoadState("networkidle");

  await expect(publishButton(page)).toBeEnabled();
  // The review reads the changes as it opens: what it shows is that.
  const read = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/v1/drafts" && response.request().method() === "GET",
  );
  await mouseClick(page, publishButton(page));
  await read;
  const review = page.getByRole("dialog", { name: "Publish Welcome?" });
  await seeWhatChanged(review);
  await expect(review).toContainText("Welcome, friend");

  // Someone else (another tab, a colleague) changes it while the review is open.
  await asPerson(owner, workspaceId, "PUT", subject, { value: "Welcome, stranger" });
  await mouseClick(page, review.getByRole("button", { name: "Publish Welcome" }));
  await expect(review.getByRole("alert")).toContainText("Welcome changed while this was open");
  await expect(review).toContainText("Welcome, stranger");
  expect(await liveSubject(owner)).toBe("Welcome aboard");

  // Seen now: it publishes.
  await mouseClick(page, review.getByRole("button", { name: "Publish Welcome" }));
  await expect(review).toBeHidden();
  await expect.poll(() => liveSubject(owner)).toBe("Welcome, stranger");
});

/** How many emails Acme has. */
async function emailCount(owner: SeededPerson): Promise<number> {
  const response = await asPerson(owner, owner.workspaces.Acme!, "GET", "/v1/templates");
  return ((await response.json()) as { templates: unknown[] }).templates.length;
}

test("double-clicking a template again while the email is being made makes one email", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await goTo(page, "Emails");
  const before = await emailCount(owner);

  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const gallery = page.getByRole("dialog", { name: "New email" });
  const card = gallery.getByText("Receipt", { exact: true });
  await expect(card).toBeVisible();
  const making = await hold(page, "**/v1/templates/*", "PUT");
  await card.dblclick();
  await making.seen;
  await card.dblclick();
  await page.waitForTimeout(300);
  making.release();

  await expect(page.getByRole("heading", { name: "Receipt", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await emailCount(owner)).toBe(before + 1);
});

function designer(page: Page) {
  return page.getByRole("region", { name: "Email designer" });
}

test("Save as section can't be cancelled while it saves, so what it does is what's shown", async ({
  page,
}) => {
  const owner = await seedPerson({
    Acme: { ...welcome, slots: { subject: "Welcome", body: "<p>Glad you're here.</p>" } },
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "welcome");
  const body = designer(page).getByRole("list", { name: "Email", exact: true });
  await body.getByRole("button", { name: /^Text "Glad you're here/ }).click();
  await designer(page)
    .getByRole("region", { name: "Properties" })
    .getByRole("button", { name: /^Save .* as a section$/ })
    .click();
  const save = page.getByRole("dialog", { name: "Save as section" });
  await save.getByRole("textbox", { name: "Name" }).fill("Greeting");
  await mouseClick(page, save.getByRole("switch", { name: "Keep in sync" }));

  const saving = await hold(page, "**/v1/sections");
  await mouseClick(page, save.getByRole("button", { name: "Save section" }));
  await saving.seen;
  await expect(save.getByRole("button", { name: "Saving…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(save).toBeVisible();
  await expect(save.getByRole("button", { name: "Cancel" })).toBeDisabled();

  saving.release();
  await expect(save).toBeHidden();
  await expect(body.getByRole("button", { name: 'Section "Greeting"', exact: true })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
});

test("two keys made at once are both shown, each once", async ({ page }) => {
  const owner = await seedPerson({ Acme: welcome });
  await signIn(page, owner);
  await goTo(page, "Keys");
  await expect(page.getByRole("heading", { name: "Keys", level: 1 })).toBeVisible();

  // The first key is slow to come back; the second is made meanwhile.
  let first = true;
  await page.route("**/v1/keys", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (first) {
      first = false;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    return route.continue();
  });
  const sending = page.getByRole("form", { name: "For sending from your app" });
  const tools = page.getByRole("form", { name: "For developer tools" });
  await mouseClick(page, sending.getByRole("button", { name: /^Make a test key/ }));
  await mouseClick(page, tools.getByRole("button", { name: /^Make a test key/ }));

  const shown = page.getByRole("textbox", { name: "Your new key" });
  await expect(shown).toHaveCount(2);
  const [one, two] = await Promise.all([shown.nth(0).inputValue(), shown.nth(1).inputValue()]);
  expect(one).toMatch(/^lv_/);
  expect(two).toMatch(/^lv_/);
  expect(one).not.toBe(two);
  // Each goes with its own Done.
  await mouseClick(page, page.getByRole("button", { name: "Done" }).first());
  await expect(shown).toHaveCount(1);
});
