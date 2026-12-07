import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { promisify } from "node:util";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedStayline } from "../../reference-app/src/workspace.ts";
import { apiUrl, asPerson, linkIn, mailTo, publish, seedPerson, signIn } from "./seed.ts";
import { goTo, mouseClick, openFromEmailMenu, showDeveloperDetails, switchTo } from "./ui.ts";

/**
 * Setup takes minutes (spec #50): a new person signs up and has a test email in their own inbox
 * within ten clicks, the Getting started list on Emails ticks itself, and a developer copies a
 * working call from the email's page. Driven with the real mouse.
 */

const run = promisify(execFile);
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 900 } });

/** Counts the clicks a person makes, each with the mouse. */
function clicker(page: Page) {
  let count = 0;
  return {
    get count() {
      return count;
    },
    async click(target: Locator) {
      await target.scrollIntoViewIfNeeded();
      await mouseClick(page, target);
      count += 1;
    },
  };
}

function checklist(page: Page): Locator {
  return page.getByRole("region", { name: "Getting started" });
}

function step(page: Page, title: string): Locator {
  return checklist(page)
    .getByRole("list", { name: "Getting started steps" })
    .getByRole("listitem", { name: new RegExp(`^${title}`) });
}

test("a new person signs up and has a test email in their inbox within ten clicks", async ({
  page,
  context,
}) => {
  const email = `new-${randomUUID().slice(0, 8)}@example.test`;
  const person = clicker(page);

  await page.goto("/sign-up");
  await page.getByLabel("Your name or your business's name", { exact: true }).fill("Maple Court");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await person.click(page.getByRole("button", { name: "Sign up" }));

  // Emails, empty: Getting started's first step is the one "Create your first email".
  await expect(checklist(page)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create your first email" })).toHaveCount(0);
  await expect(checklist(page)).toContainText("0 of 3 done");
  await expect(step(page, "Create your first email")).not.toHaveAccessibleName(/done$/);
  await shot(page, "getting-started");
  await page.waitForLoadState("networkidle");

  // The step has its own New email.
  await person.click(
    step(page, "Create your first email").getByRole("button", { name: "New email" }),
  );
  const gallery = page.getByRole("dialog", { name: "New email" });
  await person.click(
    gallery
      .locator("label")
      .filter({ has: page.getByRole("radio", { name: "Welcome", exact: true }) })
      .getByText("Welcome", { exact: true }),
  );
  await person.click(gallery.getByRole("button", { name: "Create email" }));
  await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
  // The new email's page settles (its preview and status load) before the click is aimed.
  await page.waitForLoadState("networkidle");

  await person.click(page.getByRole("main").getByRole("button", { name: "Send test" }).first());
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  // Your own sign-in email, once the link emailed at sign-up proves it (a password proves nothing
  // about it, docs/adr/0071, 0086): opened in a new tab, and this one notices.
  await expect(dialog.getByLabel("Send a test to")).toHaveValue(email);
  await expect(dialog).toContainText(`Open the link we emailed to ${email}, in this browser.`);
  const inbox = await context.newPage();
  await inbox.goto(await linkIn(email, "Confirm your email"));
  await expect(inbox.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  await inbox.close();
  await page.bringToFront();
  await expect(dialog.getByRole("button", { name: "Send test" })).toBeVisible({ timeout: 10_000 });
  await shot(page, "send-test-own-address");
  await person.click(dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${email}`);

  await expect
    .poll(async () => (await mailTo(email)).filter((m) => m.subject.startsWith("[Test]")).length)
    .toBe(1);
  expect(person.count).toBeLessThan(10);
  // No test address to add and confirm: only the one link that confirmed their own email.
  expect((await mailTo(email)).filter((m) => /test address/i.test(m.subject))).toEqual([]);
  expect((await mailTo(email)).filter((m) => m.subject === "Confirm your email").length).toBe(1);

  // Back on Emails, the first step has ticked itself.
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Emails/ }),
  );
  await expect(step(page, "Create your first email")).toHaveAccessibleName(/, done$/);
  await expect(checklist(page)).toContainText("1 of 3 done");
});

/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

test("the whole chain: sign up, an email from a starter, the logo, a test, and it's in Sent", async ({
  page,
  context,
}) => {
  const email = `chain-${randomUUID().slice(0, 8)}@example.test`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name or your business's name", { exact: true }).fill("Maple Court");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("correct horse battery staple");
  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));
  await expect(step(page, "Create your first email")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // An email from the Welcome starter.
  await mouseClick(page, page.getByRole("button", { name: "New email" }).first());
  const gallery = page.getByRole("dialog", { name: "New email" });
  await mouseClick(
    page,
    gallery
      .locator("label")
      .filter({ has: page.getByRole("radio", { name: "Welcome", exact: true }) })
      .getByText("Welcome", { exact: true }),
  );
  await mouseClick(page, gallery.getByRole("button", { name: "Create email" }));
  await expect(page.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");

  // The logo, asked for by the empty Logo block and uploaded there.
  const designer = page.getByRole("region", { name: "Email designer" });
  const logo = designer
    .getByRole("list", { name: "Email", exact: true })
    .getByRole("button", { name: "Logo", exact: true });
  await mouseClick(page, logo);
  const ask = designer.getByRole("region", { name: "Properties" }).getByRole("region", {
    name: "Add your logo",
  });
  const chooser = page.waitForEvent("filechooser");
  await mouseClick(page, ask.getByRole("button", { name: "Upload your logo" }));
  await (await chooser).setFiles({ name: "maple-logo.png", mimeType: "image/png", buffer: PNG });
  await expect(logo.locator("img")).toBeVisible();
  await expect(ask).toHaveCount(0);
  await shot(page, "chain-logo");

  // A test to their own address, once its emailed link proves it (docs/adr/0071).
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Send test" }).first());
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog.getByLabel("Send a test to")).toHaveValue(email);
  await mouseClick(page, dialog.getByRole("button", { name: "Send the link again" }));
  await expect(dialog.getByRole("status")).toContainText(`We sent a new link to ${email}`);
  const inbox = await context.newPage();
  await inbox.goto(await linkIn(email, "Confirm your email"));
  await expect(inbox.getByRole("heading", { name: "Welcome", level: 1 })).toBeVisible();
  await inbox.close();
  await page.bringToFront();
  await expect(dialog.getByRole("button", { name: "Send test" })).toBeVisible({ timeout: 10_000 });
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${email}`);
  await expect
    .poll(async () => (await mailTo(email)).filter((m) => m.subject.startsWith("[Test]")).length)
    .toBe(1);
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));

  // Sent lists it, marked Test.
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Sent/ }),
  );
  await expect(page.getByRole("heading", { name: "Sent", level: 1 })).toBeVisible();
  const row = page
    .getByRole("main")
    .getByRole("list", { name: "Sent emails" })
    .getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Welcome");
  await expect(row).toContainText(email);
  await expect(row.getByText("Test", { exact: true })).toBeVisible();
  await shot(page, "chain-sent");
});

const booking = {
  template: "booking.confirmed",
  schema: {
    type: "object",
    properties: { firstName: { type: "string" }, reference: { type: "string" } },
  },
  sample: { firstName: "Ada", reference: "B-1042" },
  slots: { subject: "Booking {{ reference }} is confirmed", body: "<p>Hi {{ firstName }}</p>" },
};

test("a new workspace with only its account's common email still has Create your first email to do, with New email", async ({
  page,
}) => {
  const person = await seedPerson({});
  const { accountId, workspaces } = await seedStayline({
    baseUrl: apiUrl,
    fetch: globalThis.fetch,
    operator: person,
  });
  // A new property starts with the Account's common Booking confirmed, and nothing of its own.
  const made = await asPerson(
    person,
    workspaces["metro-suites"].workspaceId,
    "POST",
    "/v1/workspaces",
    {
      name: "Lakeside House",
      accountId,
    },
  );
  expect(made.status).toBe(201);
  const { workspaceId } = (await made.json()) as { workspaceId: string };
  await signIn(page, person);
  await page.goto(`/w/${workspaceId}`);
  await expect(page.getByRole("main")).toContainText("Booking confirmed");
  const first = step(page, "Create your first email");
  await expect(first).not.toHaveAccessibleName(/done$/);
  await shot(page, "getting-started-common-only");
  await page.waitForLoadState("networkidle");
  await mouseClick(page, first.getByRole("button", { name: "New email" }));
  await expect(page.getByRole("dialog", { name: "New email" })).toBeVisible();
});

test("Getting started ticks the logo once it's added, and stays dismissed", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await signIn(page, owner);
  await expect(step(page, "Create your first email")).toHaveAccessibleName(/, done$/);
  await expect(step(page, "Add your logo")).not.toHaveAccessibleName(/done$/);
  await expect(step(page, "Connect your email provider")).toContainText("(optional)");
  // "Add your logo" has one way: Upload logo, a page away on Brand.
  await expect(step(page, "Add your logo").getByRole("link")).toHaveText(["Upload logo"]);
  await expect(step(page, "Add your logo").getByRole("button")).toHaveCount(0);
  await shot(page, "getting-started-logo");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "getting-started-logo-phone");
  await page.setViewportSize({ width: 1280, height: 900 });

  // Its links go where each step is done.
  await mouseClick(page, step(page, "Add your logo").getByRole("link", { name: "Upload logo" }));
  await expect(page).toHaveURL(/\/theme#field-logoUrl$/);
  await expect(page.locator("button", { hasText: "Upload logo" })).toBeVisible();
  await shot(page, "brand-no-logo");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "brand-no-logo-phone");
  await page.setViewportSize({ width: 1280, height: 900 });
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/logoUrl", {
    value: "https://example.com/logo.png",
  });
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Emails/ }),
  );
  await expect(step(page, "Add your logo")).toHaveAccessibleName(/, done$/);
  await expect(checklist(page)).toContainText("2 of 3 done");

  await mouseClick(
    page,
    step(page, "Connect your email provider").getByRole("link", { name: "Set up sending" }),
  );
  await expect(page.getByRole("heading", { name: "Sending", level: 1 })).toBeVisible();
  await page.goBack();
  await mouseClick(page, checklist(page).getByRole("button", { name: "Dismiss" }));
  await expect(checklist(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  await expect(checklist(page)).toHaveCount(0);
});

test("from an email's page, a developer copies a working call with a test key made there", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Booking confirmed/ })
    .click();
  await expect(page.getByRole("heading", { name: "Booking confirmed", level: 1 })).toBeVisible();
  // The page reads what it starts from first, so nothing moves under the next click.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  await shot(page, "email-page");

  await openFromEmailMenu(page, "Send from your app");
  const panel = page.getByRole("dialog", { name: "Send from your app" });
  // Not published yet: the app would have nothing to send.
  await expect(panel.getByRole("note")).toContainText("Publish this one first");
  const code = panel.getByRole("tabpanel");
  // curl first, with the email's key, the person's address and its example details.
  await expect(panel.getByRole("tab", { name: "curl" })).toHaveAttribute("aria-selected", "true");
  await expect(code).toContainText('"email": "booking.confirmed"');
  await expect(code).toContainText(`"to": "${owner.email}"`);
  await expect(code).toContainText('"firstName": "Ada"');
  // No key is ever shown again: the code reads one from the environment.
  await expect(code).toContainText("Bearer $LIVERY_SEND_KEY");
  await expect(code).not.toContainText("lv_");
  await shot(page, "send-from-app");

  for (const [tab, text] of [
    ["Node", "process.env.LIVERY_SEND_KEY"],
    ["Python", 'os.environ["LIVERY_SEND_KEY"]'],
    ["PHP", "getenv('LIVERY_SEND_KEY')"],
  ] as const) {
    await mouseClick(page, panel.getByRole("tab", { name: tab }));
    await expect(panel.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    await expect(code).toContainText(text);
    await expect(code).toContainText("booking.confirmed");
  }
  await mouseClick(page, panel.getByRole("button", { name: "Done" }));

  await publish(page);
  await openFromEmailMenu(page, "Send from your app");
  await expect(panel.getByRole("note")).toHaveCount(0);
  // The language picked last stays picked.
  await expect(panel.getByRole("tab", { name: "PHP" })).toHaveAttribute("aria-selected", "true");
  await mouseClick(page, panel.getByRole("tab", { name: "curl" }));
  await mouseClick(page, panel.getByRole("button", { name: "Make a test key" }));
  await expect(panel.getByRole("status")).toContainText("Your test key is in the code above");
  await expect(code).toContainText("Bearer lv_test_send_");
  await mouseClick(page, panel.getByRole("button", { name: "Copy" }));
  await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
  await shot(page, "send-from-app-key");

  // What was copied runs as it is.
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const { stdout } = await run("sh", ["-c", copied]);
  expect(JSON.parse(stdout)).toMatchObject({ status: "sent", test: true });

  // A test key's email is under Sent › From test keys, and the key isn't shown again.
  await mouseClick(page, panel.getByRole("link", { name: "Sent › From test keys" }));
  const inbox = page.getByRole("list", { name: "From test keys" }).getByRole("listitem");
  await expect(inbox).toHaveCount(1);
  await expect(inbox.first()).toContainText(owner.email);
  await page.goBack();
  // The page reads what it starts from again first, and the designer takes its width.
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  await openFromEmailMenu(page, "Send from your app");
  await expect(panel.getByRole("tabpanel")).toContainText("Bearer $LIVERY_SEND_KEY");

  // On a phone-width window the panel fits.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByRole("button", { name: "Copy" })).toBeVisible();
  await shot(page, "send-from-app-phone");
  await mouseClick(page, panel.getByRole("button", { name: "Done" }));

  // The app has sent: Getting started ticks "Connect your email provider" by itself.
  await page.setViewportSize({ width: 1280, height: 900 });
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Emails/ }),
  );
  await expect(step(page, "Connect your email provider")).toHaveAccessibleName(/, done$/);
  await expect(step(page, "Add your logo")).not.toHaveAccessibleName(/done$/);
});

test("Sending is three cards for developers; a Workspace follows its Account's choice until it changes it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  // An app that sends is offered with developer details on.
  await showDeveloperDetails(page);
  await goTo(page, "Sending");
  const same = page.getByRole("group", { name: /^Same as / });
  await expect(same).toContainText("Livery sends your emails for you.");
  await shot(page, "sending-same-as");

  await mouseClick(page, same.getByRole("button", { name: "Change" }));
  const ways = page.getByRole("list", { name: "Ways to send" });
  const livery = ways.getByRole("listitem").filter({ hasText: "Livery sends it" });
  const app = ways.getByRole("listitem").filter({ hasText: /Your (app|developers) send/ });
  const provider = ways.getByRole("listitem").filter({ hasText: "Your email provider" });
  await expect(livery).toHaveAttribute("aria-current", "true");
  await expect(livery).toContainText("In use");
  await expect(livery).toContainText("Use your own domain");
  await expect(provider.getByRole("button", { name: "Connect your email provider" })).toBeVisible();
  await shot(page, "sending-cards");

  // This Workspace's own choice.
  await mouseClick(page, app.getByRole("button", { name: /^Use this/ }));
  await mouseClick(page, page.getByRole("button", { name: "Yes, my app sends them" }));
  await expect(app).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("This workspace's own choice.")).toBeVisible();
  await mouseClick(page, page.getByRole("button", { name: /^Use the same as / }));
  await expect(same).toContainText("Livery sends your emails for you.");

  // The Account's choice, from the Account area, reaches the Workspace.
  // The Account (named after the person who signed up) sets it for all its workspaces.
  await expect(same).toHaveAccessibleName("Same as Op");
  await switchTo(page, "Op", true);
  await mouseClick(
    page,
    page.getByRole("navigation", { name: "Account" }).getByRole("link", { name: "Sending" }),
  );
  await expect(page.getByRole("heading", { name: "Sending", level: 1 })).toBeVisible();
  await expect(page.getByRole("group", { name: /^Same as / })).toHaveCount(0);
  // The account's own domain, in Livery's card, has loaded: the cards stay where they are.
  await expect(page.getByRole("link", { name: "Use your own domain" })).toBeVisible();
  const accountApp = page
    .getByRole("list", { name: "Ways to send" })
    .getByRole("listitem")
    .filter({ hasText: /Your (app|developers) send/ });
  await mouseClick(page, accountApp.getByRole("button", { name: /^Use this/ }));
  await mouseClick(page, page.getByRole("button", { name: "Yes, my app sends them" }));
  await expect(accountApp).toHaveAttribute("aria-current", "true");
  await shot(page, "account-sending");

  await switchTo(page, "Acme");
  await goTo(page, "Sending");
  await expect(same).toContainText(/Your (app|developers' code) sends your emails/);
});
