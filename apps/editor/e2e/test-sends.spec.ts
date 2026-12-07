import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { joinAs, linkIn, mailTo, seedPerson, signIn } from "./seed.ts";
import { mouseClick, openTemplateNamed } from "./ui.ts";
import type { Locator, Page } from "@playwright/test";

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Opens Send test from the email's header: the test, with the email it sends. */
async function openSendTest(page: Page) {
  await page.getByRole("main").getByRole("button", { name: "Send test" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Picks "Another address…": the form that adds and confirms an address besides your own. */
async function anotherAddress(dialog: Locator) {
  await dialog.getByLabel("Send a test to").selectOption({ label: "Another address…" });
  await expect(dialog.getByLabel("Your email address for tests")).toBeVisible();
}

const booking = {
  template: "booking.confirmed",
  schema: { type: "object", properties: { firstName: { type: "string" } } },
  sample: { firstName: "Ada" },
  slots: { subject: "Your booking", body: "<p>Hi {{ firstName }}</p>" },
};

test("an operator adds a test address, confirms it from the email, and sends a Template to it as a test", async ({
  page,
}) => {
  const person = await seedPerson({ Acme: booking });
  const inbox = `inbox-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, person);

  // Your own sign-in email is offered first; another address is added right there.
  await openTemplateNamed(page, "booking.confirmed");
  let preview = await openSendTest(page);
  await expect(preview.getByLabel("Send a test to")).toHaveValue(person.email);
  await anotherAddress(preview);
  const address = preview.getByLabel("Your email address for tests");
  await expect(address).toHaveValue("");
  await address.fill(inbox);
  await preview.getByRole("button", { name: "Confirm this address" }).click();
  await expect(preview.getByRole("status")).toContainText(
    `We emailed a confirmation link to ${inbox}`,
  );

  await preview.getByRole("button", { name: "Done" }).click();

  // The confirmation email's link opens a page; only its Confirm button confirms.
  const [confirmation] = await mailTo(inbox);
  const link = confirmation?.text.match(/https?:\/\/\S+/)?.[0];
  expect(link).toBeDefined();
  await page.goto(link!);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("heading", { name: "Confirmed" })).toBeVisible();

  await page.goto("/");
  await openTemplateNamed(page, "booking.confirmed");
  preview = await openSendTest(page);
  await preview.getByLabel("Send a test to").selectOption(inbox);
  await preview.getByRole("button", { name: "Send test" }).click();
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${inbox}`);

  const sent = (await mailTo(inbox)).filter((m) => m.subject.startsWith("[Test]"));
  expect(sent).toMatchObject([{ subject: "[Test] Your booking" }]);

  // It says who it would come from once, with the email, and that it's sent from Livery's test
  // address.
  await expect(preview.getByLabel("Send as")).toHaveCount(0);
  await expect(preview).not.toContainText("Would come from:");
  await expect(preview.getByText("From", { exact: true })).toHaveCount(1);
  await preview.getByRole("button", { name: "About tests" }).click();
  await expect(
    page.getByRole("tooltip").filter({ hasText: "It comes from Livery, not your own address" }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "About tests" }).click();

  // Taken off the list right here, with the mouse: tests go to your own address again.
  await mouseClick(page, preview.getByRole("button", { name: `Remove ${inbox}` }));
  await expect(preview.getByLabel("Send a test to")).toHaveValue(person.email);
  await expect(preview.getByLabel("Send a test to").locator("option")).toHaveText([
    `${person.email} (you)`,
    "Another address…",
  ]);
});

test("Send test notices a confirmation made in another tab, without a reload", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  const inbox = `inbox-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const preview = await openSendTest(page);
  await anotherAddress(preview);
  await preview.getByLabel("Your email address for tests").fill(inbox);
  await preview.getByRole("button", { name: "Confirm this address" }).click();
  await expect(preview.getByRole("status")).toContainText("We emailed a confirmation link");

  // Confirmed elsewhere: the link's Confirm button posts to the same address.
  const link = (await mailTo(inbox))[0]?.text.match(/https?:\/\/\S+/)?.[0];
  await fetch(link!, { method: "POST" });

  await expect(preview.getByLabel("Send a test to")).toHaveValue(inbox, { timeout: 10_000 });
  await expect(preview).toContainText("This email as it is now");
  // The very first send works.
  await preview.getByRole("button", { name: "Send test" }).click();
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${inbox}`);
});

test("Send test notices a confirmation clicked in another tab while this one waits in the background", async ({
  page,
  context,
}) => {
  const person = await seedPerson({ Acme: booking });
  const inbox = `inbox-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const preview = await openSendTest(page);
  await anotherAddress(preview);
  await preview.getByLabel("Your email address for tests").fill(inbox);
  await preview.getByRole("button", { name: "Confirm this address" }).click();
  await expect(preview.getByRole("status")).toContainText("We emailed a confirmation link");

  // The link from the dev outbox, opened and confirmed in a second tab.
  const link = (await mailTo(inbox))[0]?.text.match(/https?:\/\/\S+/)?.[0];
  const other = await context.newPage();
  await other.goto(link!);
  await other.getByRole("button", { name: "Confirm" }).click();
  await expect(other.getByRole("heading", { name: "Confirmed" })).toBeVisible();

  // Back on the first tab, with no click: it has noticed.
  await page.bringToFront();
  await expect(preview.getByLabel("Send a test to")).toHaveValue(inbox, { timeout: 10_000 });
  await expect(preview.getByRole("button", { name: "Send the link again" })).toHaveCount(0);
});

test("signing up emails the Confirm your email link; Emails says so quietly, and opening it keeps the password", async ({
  page,
  context,
}) => {
  const email = `new-${randomUUID().slice(0, 8)}@example.test`;
  const password = "correct horse battery staple";
  await page.goto("/sign-up");
  await page.getByLabel("Your name or your business's name", { exact: true }).fill("Maple Court");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await mouseClick(page, page.getByRole("button", { name: "Sign up" }));

  // They land on Emails as before: nothing waits on the link but sending.
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  const banner = page.getByRole("status", { name: "Confirm your email" });
  await expect(banner).toContainText(`open the link we sent to ${email}`);
  await shot(page, "a-confirm-banner");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "a-confirm-banner-390");
  await page.setViewportSize({ width: 1280, height: 900 });

  // The email says what it's for, and nothing about signing in differently afterwards.
  const [confirm] = (await mailTo(email)).filter((m) => m.subject === "Confirm your email");
  expect(confirm?.text).toContain("Your password stays the same.");
  expect(confirm?.text).not.toContain("From then on");

  // Opened in a new tab of this browser: it lands in Livery, confirmed.
  const other = await context.newPage();
  await other.goto(await linkIn(email, "Confirm your email"));
  await expect(other.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
  await expect(other.getByRole("status", { name: "Confirm your email" })).toHaveCount(0);
  await other.close();
  await page.bringToFront();
  await expect(banner).toHaveCount(0, { timeout: 10_000 });

  // Their password still signs them in.
  await context.clearCookies();
  await signIn(page, { email, password });
  await expect(page.getByRole("heading", { name: "Emails", level: 1 })).toBeVisible();
});

test("a person whose sign-in email isn't confirmed is told in Send test, gets the link again, opens it, and then sends a test", async ({
  page,
  context,
}) => {
  // A password sign-up proves nothing about the address (docs/adr/0071).
  const person = await seedPerson({ Acme: booking }, { proven: false });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await page.waitForLoadState("networkidle");
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Send test" }).first());
  const preview = page.getByRole("dialog", { name: "Send a test" });
  await expect(preview.getByLabel("Send a test to")).toHaveValue(person.email);
  await expect(preview).toContainText(
    `Confirm your email to send yourself tests. Open the link we emailed to ${person.email}, in this browser.`,
  );
  await expect(preview.getByRole("button", { name: "Send test" })).toHaveCount(0);
  // Confirming changes nothing about how they sign in, so nothing says it does.
  await expect(preview).not.toContainText("From then on");
  await expect(preview).not.toContainText("signs you in");
  await shot(page, "a-sendtest-unconfirmed");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "a-sendtest-unconfirmed-390");
  await page.setViewportSize({ width: 1280, height: 900 });

  await mouseClick(page, preview.getByRole("button", { name: "Send the link again" }));
  await expect(preview.getByRole("status")).toContainText(`We sent a new link to ${person.email}`);

  // The newest link, in a new tab: it lands back on this email.
  const other = await context.newPage();
  await other.goto(await linkIn(person.email, "Confirm your email"));
  await expect(other.getByRole("heading", { name: "Booking confirmed", level: 1 })).toBeVisible();
  await other.close();
  await page.bringToFront();

  // Back here, without a reload, Send test works.
  const send = preview.getByRole("button", { name: "Send test" });
  await expect(send).toBeVisible({ timeout: 10_000 });
  await expect(preview).not.toContainText("Confirm your email");
  await mouseClick(page, send);
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${person.email}`);
  expect((await mailTo(person.email)).map((m) => m.subject)).toContain("[Test] Your booking");
});

test("a test goes to someone else in the workspace, picked from the list, and what was sent doesn't linger beside another address", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const editor = await joinAs(owner, "Acme", "editor");
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  const preview = await openSendTest(page);
  const to = preview.getByLabel("Send a test to");
  // The help is behind the i, not a paragraph under the list.
  const help = page.getByRole("tooltip").filter({ hasText: "its subject starts with [Test]" });
  await expect(help).toBeHidden();
  await mouseClick(page, preview.getByRole("button", { name: "About tests" }));
  await expect(help).toBeVisible();
  await mouseClick(page, preview.getByRole("button", { name: "About tests" }));
  await expect(help).toBeHidden();

  await to.selectOption(editor.email);
  await shot(page, "a-sendtest-person");
  await mouseClick(page, preview.getByRole("button", { name: "Send test" }));
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${editor.email}`);
  expect((await mailTo(editor.email)).map((m) => m.subject)).toContain("[Test] Your booking");

  await anotherAddress(preview);
  await expect(preview).not.toContainText("Sent a test to");
  await shot(page, "a-sendtest-another");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "a-sendtest-another-390");
});

test("a designed email sends a test from the same place in its header", async ({ page }) => {
  const person = await seedPerson({ Acme: booking });
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  await expect(page.getByRole("region", { name: "Email designer" })).toBeVisible();
  const preview = await openSendTest(page);
  // Your sign-in email needs no confirming: the test goes at once.
  await expect(preview.getByLabel("Send a test to")).toHaveValue(person.email);
  await preview.getByRole("button", { name: "Send test" }).click();
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${person.email}`);
  expect((await mailTo(person.email)).map((m) => m.subject)).toContain("[Test] Your booking");
});

test("Send test notices a confirmation from the outbox opened in a new tab, confirmed and closed", async ({
  page,
  context,
}) => {
  const person = await seedPerson({ Acme: booking });
  const inbox = `inbox-${randomUUID().slice(0, 8)}@example.test`;
  await signIn(page, person);
  await openTemplateNamed(page, "booking.confirmed");
  const preview = await openSendTest(page);
  await anotherAddress(preview);
  await preview.getByLabel("Your email address for tests").fill(inbox);
  await preview.getByRole("button", { name: "Confirm this address" }).click();
  await expect(preview.getByRole("status")).toContainText("We emailed a confirmation link");

  // As the evaluator did: the outbox in a new tab, its link, Confirm, the tab closed.
  const [mail] = await mailTo(inbox);
  // It says which Workspace it's for: one person may confirm the same address in several.
  expect(mail?.subject).toBe("Confirm your Livery test address for Acme");
  const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
  const other = await context.newPage();
  await other.goto(link!);
  await expect(other.getByText("from Acme")).toBeVisible();
  await other.getByRole("button", { name: "Confirm" }).click();
  await expect(other.getByRole("heading", { name: "Confirmed" })).toBeVisible();
  await other.close();
  await page.bringToFront();
  // The tab coming back into view looks again at once.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(preview.getByLabel("Send a test to")).toHaveValue(inbox, { timeout: 2_000 });
  await preview.getByRole("button", { name: "Send test" }).click();
  await expect(preview.getByRole("status")).toContainText(`Sent a test to ${inbox}`);
});
