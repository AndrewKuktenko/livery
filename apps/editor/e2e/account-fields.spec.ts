import { expect, test, type Locator, type Page } from "@playwright/test";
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
  bodyText,
  changesItem,
  mouseClick,
  openFromEmailMenu,
  openTemplateNamed,
  showSentEmail,
  switchTo,
} from "./ui.ts";

/**
 * Account › Fields: what the Account's app sends with each email, and what each workspace fills
 * in, in two sections. Driven with the mouse, as a person would.
 */

test.use({ viewport: { width: 1280, height: 860 } });

const moveOut = {
  template: "move.out",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Moving out", body: "<p>Leaving on {{ move_out_date }}</p>" },
};

function accountNav(page: Page) {
  return page.getByRole("navigation", { name: "Account" });
}

/** Opens Account › Fields for the Account the person signed up with. */
async function openFields(page: Page): Promise<void> {
  await switchTo(page, "Op", true);
  await mouseClick(page, accountNav(page).getByRole("link", { name: "Fields" }));
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
}

async function owner(): Promise<{ person: SeededPerson; workspaceId: string }> {
  const person = await seedPerson({ Stayline: moveOut });
  return { person, workspaceId: person.workspaces["Stayline"]! };
}

test("an Owner adds Move-out date with a key, and App name, on Account › Fields", async ({
  page,
}) => {
  const { person } = await owner();
  await signIn(page, person);
  await openFields(page);

  const sent = page.getByRole("region", { name: "Sent by your app with each email" });
  const filled = page.getByRole("region", { name: "Filled in by each workspace" });
  await expect(sent).toBeVisible();
  await expect(filled).toBeVisible();

  // The key is a developer's: the form has no place for it until developer details are on.
  await mouseClick(page, sent.getByRole("button", { name: "Add a field" }));
  await expect(page.getByLabel("Key for developers")).toHaveCount(0);
  await mouseClick(page, page.getByRole("button", { name: "Cancel" }));
  await mouseClick(page, accountNav(page).getByRole("button", { name: /^You\b/ }));
  await mouseClick(page, page.getByRole("menuitemcheckbox", { name: "Show developer details" }));
  await page.keyboard.press("Escape");

  await mouseClick(page, sent.getByRole("button", { name: "Add a field" }));
  const form = page.getByRole("form", { name: "Add a field" });
  await expect(form.getByLabel("Field name")).toBeFocused();
  await page.keyboard.type("Move-out date");
  await form.getByLabel("Type").selectOption("date");
  await form.getByLabel("Example").fill("2026-12-31");
  await form.getByLabel("Key for developers").fill("move_out_date");
  await mouseClick(page, form.getByRole("button", { name: "Add field" }));
  await expect(form).toHaveCount(0);
  const row = sent.getByRole("listitem").filter({ hasText: "Move-out date" });
  await expect(row).toContainText("Date");
  await expect(row).toContainText("2026-12-31");
  await expect(row.locator("code")).toHaveText("move_out_date");

  await mouseClick(page, filled.getByRole("button", { name: "Add a field" }));
  await expect(page.getByLabel("Key for developers")).toHaveCount(0);
  await page.keyboard.type("App name");
  await mouseClick(
    page,
    page.getByRole("form", { name: "Add a field" }).getByRole("button", { name: "Add field" }),
  );
  await expect(filled.getByRole("listitem").filter({ hasText: "App name" })).toBeVisible();
  // Each stays in its own section.
  await expect(sent).not.toContainText("App name");
  await expect(filled).not.toContainText("Move-out date");

  // A field's name and example change; its type too, while no email uses it.
  await mouseClick(page, sent.getByRole("button", { name: "More for Move-out date" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /^Edit/ }));
  const edit = page.getByRole("dialog", { name: "Move-out date" });
  await edit.getByLabel("Field name").fill("Move-out day");
  await mouseClick(page, edit.getByRole("button", { name: "Save" }));
  await expect(sent.getByRole("listitem").filter({ hasText: "Move-out day" })).toBeVisible();
});

test("a field an email uses can't be removed, and says where", async ({ page }) => {
  const { person, workspaceId } = await owner();
  const listed = await asPerson(person, workspaceId, "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  await asPerson(person, workspaceId, "POST", `/v1/accounts/${accounts[0]!.accountId}/fields`, {
    name: "Move-out date",
    type: "date",
    example: "2027-01-31",
    key: "move_out_date",
  });
  await signIn(page, person);
  await openFields(page);

  const sent = page.getByRole("region", { name: "Sent by your app with each email" });
  // Developer details are off: the row says nothing of the key.
  await expect(sent.getByRole("listitem").filter({ hasText: "Move-out date" })).toBeVisible();
  await expect(sent.locator("code")).toHaveCount(0);
  await mouseClick(page, sent.getByRole("button", { name: "More for Move-out date" }));
  await mouseClick(page, page.getByRole("menuitem", { name: /^Remove/ }));
  const confirm = page.getByRole("dialog", { name: "Remove “Move-out date”?" });
  await mouseClick(page, confirm.getByRole("button", { name: "Remove field" }));
  await expect(confirm.getByRole("alert")).toContainText("can't be removed while it's used");
  await expect(confirm.getByRole("alert")).toContainText("Stayline");
  await expect(confirm.getByRole("alert")).toContainText("move.out");
  // The key stays out of the words a manager reads.
  await expect(confirm.getByRole("alert")).not.toContainText("move_out_date");
  await mouseClick(page, confirm.getByRole("button", { name: "Cancel" }));
  await expect(sent.getByRole("listitem").filter({ hasText: "Move-out date" })).toBeVisible();
});

test("Settings › Fields fills in App name but adds no fields; it links to Account › Fields", async ({
  page,
}) => {
  const { person, workspaceId } = await owner();
  const listed = await asPerson(person, workspaceId, "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  await asPerson(person, workspaceId, "POST", `/v1/accounts/${accountId}/detail-fields`, {
    label: "App name",
    type: "text",
  });
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}/details`);
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
  const settings = page.getByRole("navigation", { name: "Settings", exact: true });
  await expect(settings.getByRole("link", { name: "Fields" })).toBeVisible();

  await expect(page.getByRole("button", { name: "Add a field" })).toHaveCount(0);
  const appName = page.getByLabel("App name", { exact: true });
  await mouseClick(page, appName);
  await page.keyboard.type("Stayline Go");
  await expect(appName).toHaveValue("Stayline Go");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  await mouseClick(
    page,
    page.getByRole("link", { name: "Add fields every workspace fills in on Account › Fields" }),
  );
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
  await expect(page).toHaveURL(/\/a\/[^/]+\/fields$/);
  await expect(
    page
      .getByRole("region", { name: "Filled in by each workspace" })
      .getByRole("listitem")
      .filter({ hasText: "App name" }),
  ).toBeVisible();
});

test("a Workspace Manager sees no way to Account › Fields on Settings › Fields", async ({
  page,
}) => {
  const { person, workspaceId } = await owner();
  const manager = await joinAs(person, "Stayline", "manager");
  await signInWithLink(page, manager.email);
  await page.goto(`/w/${workspaceId}/details`);
  await expect(page.getByRole("heading", { level: 1, name: "Fields" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Account › Fields/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a field" })).toHaveCount(0);
});

test("a type change clears an example that no longer fits it, and a date needs one", async ({
  page,
}) => {
  const { person } = await owner();
  await signIn(page, person);
  await openFields(page);
  const sent = page.getByRole("region", { name: "Sent by your app with each email" });
  await mouseClick(page, sent.getByRole("button", { name: "Add a field" }));
  const form = page.getByRole("form", { name: "Add a field" });
  await form.getByLabel("Example").fill("Ada");
  await form.getByLabel("Type").selectOption("date");
  await expect(form.getByLabel("Example")).toHaveValue("");
  // Every email that prints it shows its example: a date with none can't be added.
  await form.getByLabel("Field name").fill("Move-out date");
  await expect(form.getByText("Add an example")).toBeVisible();
  await expect(form.getByRole("button", { name: "Add field" })).toBeDisabled();
  await form.getByLabel("Example").fill("2027-01-31");
  await expect(form.getByText("Add an example")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Add field" })).toBeEnabled();
});

/** The Account's name in these tests: a platform whose clients are buildings. */
const ACCOUNT = "Elevated Living";

/**
 * Elevated Living with one building, Maple Court, whose email Notice was made in the editor with
 * its own field Resident name (and `own`, when given), and, unless `accountFields` is false, the
 * Account's field Move-out date (`move_out_date`, a date, 2027-01-31).
 */
async function elevated({
  own = {},
  accountFields = true,
}: {
  own?: Record<string, { title: string; example: string }>;
  accountFields?: boolean;
} = {}): Promise<{ person: SeededPerson; workspaceId: string; accountId: string }> {
  const person = await seedPerson({ "Maple Court": moveOut });
  const workspaceId = person.workspaces["Maple Court"]!;
  const listed = await asPerson(person, workspaceId, "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  const accountId = accounts[0]!.accountId;
  await asPerson(person, workspaceId, "PATCH", `/v1/accounts/${accountId}`, { name: ACCOUNT });
  const fields = { residentName: { title: "Resident name", example: "Ada" }, ...own };
  const put = await asPerson(person, workspaceId, "PUT", "/v1/templates/notice", {
    schema: {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(fields).map(([key, { title }]) => [key, { type: "string", title }]),
      ),
    },
    sample: Object.fromEntries(Object.entries(fields).map(([key, { example }]) => [key, example])),
    source: "editor",
    name: "Notice",
  });
  expect(put.ok).toBe(true);
  await asPerson(person, workspaceId, "PUT", "/v1/templates/notice/slots/subject/en-US", {
    value: "A notice",
  });
  await asPerson(person, workspaceId, "PUT", "/v1/templates/notice/slots/body/en-US", {
    value: "<p>Hello there</p>",
  });
  if (accountFields) {
    const added = await asPerson(person, workspaceId, "POST", `/v1/accounts/${accountId}/fields`, {
      name: "Move-out date",
      type: "date",
      example: "2027-01-31",
      key: "move_out_date",
    });
    expect(added.status).toBe(201);
  }
  return { person, workspaceId, accountId };
}

/** Opens Notice, puts the cursor at the end of its body text and opens its "Insert a field". */
async function openInsertMenu(page: Page) {
  await openTemplateNamed(page, "notice");
  const text = await bodyText(page);
  await text.press("End");
  await page.keyboard.type(" ");
  const designer = page.getByRole("region", { name: "Email designer" });
  await mouseClick(page, designer.getByRole("button", { name: "Insert a field" }));
  const menu = page.getByRole("menu", { name: "Fields" });
  await expect(menu).toBeVisible();
  return { menu, text };
}

/** The names of the menu's groups, in their order. */
function groupNames(menu: Locator): Promise<(string | null)[]> {
  return menu
    .getByRole("group")
    .evaluateAll((groups) => groups.map((group) => group.getAttribute("aria-label")));
}

test("a Manager inserts Move-out date in a building's email; it previews with the Account's example", async ({
  page,
}) => {
  const { person } = await elevated();
  const manager = await joinAs(person, "Maple Court", "manager");
  await signInWithLink(page, manager.email);
  const { menu, text } = await openInsertMenu(page);

  await expect
    .poll(() => groupNames(menu))
    .toEqual(["This email's fields", `${ACCOUNT}'s fields`, "Your workspace's fields"]);
  const account = menu.getByRole("group", { name: `${ACCOUNT}'s fields` });
  await expect(account).toContainText("Move-out date");
  await expect(menu).not.toContainText("move_out_date");
  await mouseClick(page, account.getByRole("menuitem", { name: "Insert Move-out date" }));
  // A date field goes in as a date people read (ADR 0111).
  await expect(text.locator(".liquid-chip")).toHaveText("January 31, 2027");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  const sent = await showSentEmail(page);
  await expect(sent.getByText("Hello there January 31, 2027")).toBeVisible();
});

test("Add a field… named like the Account's field offers it instead", async ({ page }) => {
  const { person, workspaceId } = await elevated();
  await signIn(page, person);
  const { menu, text } = await openInsertMenu(page);

  await mouseClick(page, menu.getByRole("menuitem", { name: "Add a field…" }));
  const form = page.getByRole("form", { name: "New field" });
  await page.keyboard.type("move-out date");
  const use = form.getByRole("button", { name: `Use ${ACCOUNT}'s “Move-out date”` });
  await expect(use).toBeVisible();
  await expect(form.getByRole("button", { name: "Add and insert" })).toHaveCount(0);
  await mouseClick(page, use);
  await expect(text.locator(".liquid-chip")).toHaveText("January 31, 2027");
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();

  // The email has no field of its own for it: the Account's is the one it uses.
  const stored = await asPerson(person, workspaceId, "GET", "/v1/templates/notice");
  const { schema } = (await stored.json()) as { schema: { properties: Record<string, unknown> } };
  expect(Object.keys(schema.properties)).toEqual(["residentName"]);
  const slots = await asPerson(person, workspaceId, "GET", "/v1/templates/notice/slots");
  expect(await slots.text()).toContain('{{ move_out_date | format_date: \\"long\\" }}');
});

test("an email's own field named like the Account's keeps working, in its own group", async ({
  page,
}) => {
  const { person } = await elevated({
    own: { moveOutDate: { title: "Move-out date", example: "next Friday" } },
  });
  await signIn(page, person);
  const { menu, text } = await openInsertMenu(page);

  const own = menu.getByRole("group", { name: "This email's fields" });
  const account = menu.getByRole("group", { name: `${ACCOUNT}'s fields` });
  await expect(own).toContainText("Move-out date");
  await expect(account).toContainText("Move-out date");
  // Each is its own field: the email's chip shows the email's example, the Account's the Account's.
  await mouseClick(page, own.getByRole("menuitem", { name: "Insert Move-out date" }));
  await expect(text.locator(".liquid-chip")).toHaveText("next Friday");

  await page.keyboard.type(" ");
  const designer = page.getByRole("region", { name: "Email designer" });
  await mouseClick(page, designer.getByRole("button", { name: "Insert a field" }));
  await mouseClick(
    page,
    page
      .getByRole("menu", { name: "Fields" })
      .getByRole("group", { name: `${ACCOUNT}'s fields` })
      .getByRole("menuitem", { name: "Insert Move-out date" }),
  );
  await expect(text.locator(".liquid-chip")).toHaveText(["next Friday", "January 31, 2027"]);
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
  const sent = await showSentEmail(page);
  await expect(sent.getByText("Hello there next Friday January 31, 2027")).toBeVisible();
});

test("no Account fields: no empty group", async ({ page }) => {
  const { person } = await elevated({ accountFields: false });
  await signIn(page, person);
  const { menu } = await openInsertMenu(page);
  await expect
    .poll(() => groupNames(menu))
    .toEqual(["This email's fields", "Your workspace's fields"]);
  await page.keyboard.press("Escape");

  const fields = await openFromEmailMenu(page, "Fields");
  await expect(fields.getByRole("list")).toHaveCount(1);
  await expect(fields).not.toContainText(`${ACCOUNT}'s`);
});

test("⋯ › Fields lists the Account's fields locked", async ({ page }) => {
  const { person } = await elevated();
  await signIn(page, person);
  await openTemplateNamed(page, "notice");
  await expect(await changesItem(page, "Fields")).toContainText("1 field this email uses");
  await page.keyboard.press("Escape");

  const fields = await openFromEmailMenu(page, "Fields");
  const own = fields.getByRole("list", { name: "This email's fields" });
  await expect(own.getByLabel("Name", { exact: true })).toHaveValue("Resident name");
  const account = fields.getByRole("list", { name: `${ACCOUNT}'s fields` });
  const row = account.getByRole("listitem").filter({ hasText: "Move-out date" });
  await expect(row).toContainText("Date");
  await expect(row).toContainText("2027-01-31");
  await expect(row.getByText(`${ACCOUNT}'s field`, { exact: true })).toBeVisible();
  // Not this email's to change: nothing to type in, nothing to remove.
  await expect(account.getByRole("textbox")).toHaveCount(0);
  await expect(account.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  // No key with developer details off; with them on, the Account's key too.
  await expect(fields).not.toContainText("move_out_date");
  await mouseClick(page, fields.getByRole("button", { name: "Show keys for developers" }));
  await expect(row.getByLabel("Key", { exact: true })).toHaveText("move_out_date");
});

test("a common email offers the Account's fields too, and lists them in its Fields", async ({
  page,
}) => {
  const { person, accountId } = await elevated();
  await asPerson(person, "", "POST", "/v1/workspaces", { name: "Harbor House" });
  const made = await asPerson(person, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Move-out reminder",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  await signIn(page, person);
  await page.goto(`/a/${accountId}/emails/${id}`);

  const strip = page.getByRole("region", { name: "Subject and preview text" });
  const subject = strip.getByRole("textbox", { name: "Subject", exact: true });
  await mouseClick(page, subject);
  await page.keyboard.press("End");
  await mouseClick(page, strip.getByRole("button", { name: "Insert a field" }).first());
  const menu = page.getByRole("menu", { name: "Fields" });
  const account = menu.getByRole("group", { name: `${ACCOUNT}'s fields` });
  await expect(account).toContainText("2027-01-31");
  await mouseClick(page, account.getByRole("menuitem", { name: "Insert Move-out date" }));
  await expect(subject.locator(".liquid-chip")).toHaveText("January 31, 2027");

  // Shown with another workspace, the editor stays as it is: not started again while that
  // workspace's read of the Account's fields comes.
  const before = await subject.elementHandle();
  const shownWith = page.getByLabel("Shown with the logo, colours and fields of");
  // Shown with Harbor House first (the first by name): Maple Court's read is a new one.
  const read = page.waitForRequest((request) => request.url().endsWith("/v1/account-fields"));
  await shownWith.selectOption({ label: "Maple Court" });
  await read;
  await page.waitForLoadState("networkidle");
  await expect(subject.locator(".liquid-chip")).toHaveText("January 31, 2027");
  expect(await before.evaluate((node) => node.isConnected)).toBe(true);

  await openEmailMenuItem(page, "Fields");
  const fields = page.getByRole("dialog", { name: "Fields" });
  await expect(
    fields.getByRole("list", { name: `${ACCOUNT}'s fields` }).getByRole("listitem"),
  ).toContainText("Move-out date");
});

test("an email opens though its Account's fields don't load, and says so with Try again", async ({
  page,
}) => {
  const { person } = await elevated();
  let failing = true;
  await page.route(/\/v1\/account-fields$/, (route) =>
    failing
      ? route.fulfill({
          status: 500,
          json: { error: { code: "internal", message: "Something went wrong" } },
        })
      : route.fallback(),
  );
  await signIn(page, person);
  await openTemplateNamed(page, "notice");

  const failed = page.getByRole("alert").filter({ hasText: "Couldn't load your account's fields" });
  await expect(failed).toBeVisible();
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  failing = false;
  await mouseClick(page, failed.getByRole("button", { name: "Try again" }));
  await expect(failed).toHaveCount(0);
});

test("Send fills the Account's field from its column, for each person", async ({ page }) => {
  const { person, workspaceId } = await elevated();
  await asPerson(person, workspaceId, "PUT", "/v1/templates/notice/slots/body/en-US", {
    value: "<p>Leaving on {{ move_out_date }}</p>",
  });
  await asPerson(person, workspaceId, "POST", "/v1/publish", {});
  await signIn(page, person);
  await openTemplateNamed(page, "notice");

  await expect(async () => {
    await mouseClick(page, page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("dialog", { name: /^Send “/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  const dialog = page.getByRole("dialog", { name: "Send “Notice”" });
  const address = `sam-${Date.now().toString(36)}@example.com`;
  await dialog
    .getByLabel("Who to send to", { exact: true })
    .fill(["Email,Resident name,Move-out date", `${address},Sam,2027-03-01`].join("\n"));
  const table = dialog.getByRole("table", { name: "Who gets what" });
  await expect(table.getByRole("columnheader")).toHaveText([
    "Email",
    "Resident name",
    "Move-out date",
  ]);
  await expect(table.getByRole("row").nth(1)).toContainText("2027-03-01");
  await expect(dialog).not.toContainText("left out");
  await mouseClick(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
  await expect.poll(async () => (await mailTo(address))[0]?.text ?? "").toContain("2027-03-01");
});

test("an email from code that declares the Account's key lists it once, as the Account's, with its own example", async ({
  page,
}) => {
  const { person, workspaceId } = await elevated();
  const pushed = await asPerson(person, workspaceId, "PUT", "/v1/templates/lease", {
    schema: {
      type: "object",
      properties: {
        residentName: { type: "string", title: "Resident name" },
        move_out_date: { type: "string", format: "date", title: "Move-out date" },
      },
    },
    sample: { residentName: "Ada", move_out_date: "2030-05-05" },
  });
  expect(pushed.ok).toBe(true);
  await asPerson(person, workspaceId, "PUT", "/v1/templates/lease/slots/body/en-US", {
    value: "<p>Leaving {{ move_out_date }}</p>",
  });
  await signIn(page, person);
  await openTemplateNamed(page, "lease");
  // The chip shows the email's own example, as its preview does.
  const designer = page.getByRole("region", { name: "Email designer" });
  await expect(designer.locator(".liquid-chip").first()).toHaveText("2030-05-05");
  await expect(await changesItem(page, "Fields")).toContainText("1 field this email uses");
  await page.keyboard.press("Escape");

  const fields = await openFromEmailMenu(page, "Fields");
  const own = fields.getByRole("list", { name: "This email's fields" });
  await expect(own.getByLabel("Name", { exact: true })).toHaveCount(1);
  await expect(own.getByLabel("Name", { exact: true })).toHaveValue("Resident name");
  await expect(
    fields.getByRole("list", { name: `${ACCOUNT}'s fields` }).getByRole("listitem"),
  ).toContainText("Move-out date");
});

test("⋯ › Fields won't add a field of its own named like the Account's", async ({ page }) => {
  const { person } = await elevated();
  await signIn(page, person);
  await openTemplateNamed(page, "notice");
  const fields = await openFromEmailMenu(page, "Fields");
  await mouseClick(page, fields.getByRole("button", { name: "Add a field" }));
  await fields.getByLabel("Name", { exact: true }).last().fill("move-out Date");
  await expect(fields).toContainText(`${ACCOUNT} has this field: use theirs`);
  await expect(fields.getByRole("button", { name: "Save fields" })).toBeDisabled();
  // Another name is the email's own to add.
  await fields.getByLabel("Name", { exact: true }).last().fill("Unit");
  await expect(fields).not.toContainText("use theirs");
  await expect(fields.getByRole("button", { name: "Save fields" })).toBeEnabled();
});

/** Opens an item of a common email's ⋯ menu. */
async function openEmailMenuItem(page: Page, item: string): Promise<void> {
  await mouseClick(page, page.getByRole("button", { name: "More for this email" }));
  await mouseClick(page, page.getByRole("menuitem", { name: new RegExp(`^${item}`) }));
}
