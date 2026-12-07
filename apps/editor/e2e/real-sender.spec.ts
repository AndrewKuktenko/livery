import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiUrl, asPerson, linkIn, mailTo, seedPerson, signIn, type SeededPerson } from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed, showDeveloperDetails } from "./ui.ts";

/**
 * What recipients really get, said where people look (#79): who an email comes from in the Brand
 * preview, Send test and the Inbox view, with what's missing linked to where it's fixed; tests in
 * Sent, marked Test; each daily limit in its own words; the plan notice inside a Workspace; a
 * person on their own with no "Same as" themselves; and the confirm-your-email box wherever Livery
 * sends for someone whose email isn't confirmed. Driven with the mouse, as a person would.
 */

const booking = {
  template: "booking.confirmed",
  schema: {
    type: "object",
    properties: { firstName: { type: "string" }, reference: { type: "string" } },
  },
  sample: { firstName: "Ada", reference: "B-1" },
  slots: { subject: "Booking {{ reference }} is confirmed", body: "<p>Hi {{ firstName }}</p>" },
};

const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/sending-${name}.png`, fullPage: true });
}

/** Screens at a computer's width, then a phone's. */
async function shots(page: Page, name: string): Promise<void> {
  await shot(page, name);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, `${name}-390`);
  if (size) await page.setViewportSize(size);
}

test.use({ viewport: { width: 1280, height: 860 } });

async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await mouseClick(page, target);
}

const preview = (page: Page) => page.getByRole("region", { name: "Preview" });

async function accountOf(person: SeededPerson): Promise<string> {
  const response = await fetch(new URL("/v1/accounts", apiUrl), {
    headers: { cookie: person.cookie },
  });
  const { accounts } = (await response.json()) as { accounts: { accountId: string }[] };
  return accounts[0]!.accountId;
}

async function putOnPlan(accountId: string, plan: { monthlyAllowance: number; dailyCap: number }) {
  const response = await fetch(new URL("/dev/plan", apiUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      accountId,
      plan: { name: `e2e-${randomUUID().slice(0, 8)}`, workspaces: 5, ...plan },
    }),
  });
  expect(response.status).toBe(200);
}

/** What an app does: `POST /v1/send` with its key, `times` times. */
async function send(key: string, times: number): Promise<number[]> {
  const statuses: number[] = [];
  for (let i = 0; i < times; i++) {
    const response = await fetch(new URL("/v1/send", apiUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        email: "booking.confirmed",
        to: `guest-${String(i)}@example.test`,
        data: { firstName: "Ada", reference: "B-1042" },
      }),
    });
    statuses.push(response.status);
  }
  return statuses;
}

/** Acme with "Booking confirmed" published, and an app's send key. */
async function publishedAcme(options?: { proven?: boolean }) {
  const owner = await seedPerson({ Acme: booking }, options);
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  const made = await asPerson(owner, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    name: "App",
  });
  const { key } = (await made.json()) as { key: string };
  return { owner, workspaceId, key };
}

test("the Brand preview, Send test and the Inbox show who recipients really see, and link to what's missing", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await signIn(page, owner);

  // Livery sends it: from Livery's address for Acme, under Acme's name until the Brand has one.
  await goTo(page, "Theme");
  const from = preview(page).getByRole("definition").first();
  await expect(preview(page)).toContainText(/FromAcme <[a-z0-9-]+@mail\.livery\.local>/);
  await expect(preview(page)).toContainText("Livery's address for your emails.");
  await expect(from.getByRole("link", { name: "Send from your own address" })).toBeVisible();
  // No address of yours yet: replies would go nowhere anyone reads, and it says where to fix it.
  const fix = preview(page).getByRole("note");
  await expect(fix).toHaveText(
    "Replies go to Livery's address, where no one reads them. Add your address below",
  );
  await shots(page, "brand-preview-livery");

  await click(page, fix.getByRole("link", { name: "Add your address below" }));
  const address = page.getByLabel("Replies go to", { exact: true });
  await expect(address).toBeInViewport();
  await address.fill("hello@acme.example");
  await page.getByLabel("Sender name", { exact: true }).fill("Acme Bookings");
  await expect(preview(page)).toContainText(/FromAcme Bookings <[a-z0-9-]+@mail\.livery\.local>/);
  await expect(preview(page)).toContainText("Repliesto hello@acme.example");
  await expect(preview(page).getByRole("note")).toHaveCount(0);
  await shot(page, "brand-preview-fixed");

  // Send test shows the same, with the email it sends.
  await openTemplateNamed(page, "booking.confirmed");
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  // The email's page may still be settling: the click is tried until the dialog opens.
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await click(page, page.getByRole("main").getByRole("button", { name: "Send test" }).first());
    }
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(dialog).toContainText(/FromAcme Bookings <[a-z0-9-]+@mail\.livery\.local>/);
  await expect(dialog).toContainText("Repliesto hello@acme.example");
  await shots(page, "send-test-from");
  await click(page, dialog.getByRole("button", { name: "Done" }));

  // Through the app, it's the Brand's sender address; without one, the Inbox view says so and
  // links to where it's added.
  await asPerson(owner, workspaceId, "PATCH", "/v1/sending", { method: "app" });
  await asPerson(owner, workspaceId, "DELETE", "/v1/theme/senderAddress");
  await page.reload();
  await goTo(page, "Theme");
  // Brand's page loads when it's first opened; until then the email's own preview is still shown.
  await expect(page.getByRole("heading", { name: "Brand", level: 1 })).toBeVisible();
  await click(page, preview(page).getByRole("button", { name: "Inbox", exact: true }));
  const inbox = preview(page).getByRole("list", { name: "What inboxes show" });
  const missing = inbox.getByRole("listitem").filter({ hasText: "Sender" });
  await expect(missing).toContainText("Your emails need a sender address to go out. Add one below");
  await expect(
    preview(page).getByRole("article", { name: "This email in the inbox" }),
  ).toContainText("Acme Bookings");
  await shots(page, "inbox-no-address");
  await click(page, missing.getByRole("link", { name: "Add one below" }));
  await expect(page.getByLabel("Sender address", { exact: true })).toBeInViewport();
  await click(page, preview(page).getByRole("button", { name: "Desktop", exact: true }));
  await expect(preview(page)).toContainText("FromNo sender address yet");
});

test("a test sent from Sent's empty state shows there, marked Test, and the dialog stays open", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await goTo(page, "Sent");
  const main = page.getByRole("main");
  await expect(main.getByText("Nothing sent in the last 30 days")).toBeVisible();

  await click(page, main.getByRole("button", { name: "Send a test" }));
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await click(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(`Sent a test to ${owner.email}`);
  // The list behind it has it now; the dialog didn't go with the empty state.
  const row = main.getByRole("list", { name: "Sent emails" }).getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(dialog).toBeVisible();
  await click(page, dialog.getByRole("button", { name: "Done" }));

  await expect(row).toContainText("Booking confirmed");
  await expect(row).toContainText(owner.email);
  await expect(row).toContainText("Sent");
  await expect(row.getByText("Test", { exact: true })).toBeVisible();
  await expect(row).toContainText("Booking B-1 is confirmed");
  await expect(row).not.toContainText("[Test]");
  await shots(page, "sent-test-row");
});

test("each daily limit says what it is: Livery's address until you verify a domain, or the plan's", async ({
  page,
}) => {
  const { owner, key } = await publishedAcme();
  const accountId = await accountOf(owner);
  // 100 a day from Livery's address, under a plan that allows more.
  await putOnPlan(accountId, { monthlyAllowance: 1000, dailyCap: 101 });
  const statuses = await send(key, 101);
  expect(statuses.slice(0, 100).every((status) => status === 200)).toBe(true);
  expect(statuses[100]).toBe(429);
  // Then the plan's own cap, reached.
  await putOnPlan(accountId, { monthlyAllowance: 1000, dailyCap: 100 });
  expect(await send(key, 1)).toEqual([429]);

  await signIn(page, owner);
  await goTo(page, "Sent");
  const rows = page
    .getByRole("main")
    .getByRole("list", { name: "Sent emails" })
    .getByRole("listitem");
  await expect(rows.nth(0)).toContainText(
    "Today's emails in your plan are used up. Sending starts again at midnight (UTC).",
  );
  await expect(rows.nth(0)).not.toContainText("domain");
  await expect(rows.nth(1)).toContainText(
    "Today's 100 emails from Livery's address are used up. Send from your own domain, in Settings › Sending, to send more, or send tomorrow.",
  );
  await shot(page, "sent-daily-limits");

  // The domain page no longer promises no limit at all.
  await page.goto(`/w/${owner.workspaces.Acme!}/sending/domain`);
  await expect(page.getByText("Right now, your emails come from")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("there's no daily limit");
  await expect(
    page.getByRole("button", { name: "About The daily limit" }),
  ).toHaveAccessibleDescription("From your own domain, only your plan's daily limit applies.");
});

test("the plan notice shows to the Owner inside a Workspace too", async ({ page }) => {
  const { owner, key } = await publishedAcme();
  await putOnPlan(await accountOf(owner), { monthlyAllowance: 10, dailyCap: 100 });
  expect(await send(key, 8)).toEqual(Array.from({ length: 8 }, () => 200));

  await signIn(page, owner);
  const notice = page.getByRole("status").filter({ hasText: "80% of this month's emails" });
  await expect(notice).toBeVisible();
  await shots(page, "plan-notice-in-workspace");
  await click(page, notice.getByRole("link", { name: "See your plan" }));
  await expect(page.getByRole("heading", { name: "Plan", level: 1 })).toBeVisible();
});

test("someone with one workspace named like their account chooses how it sends, with no Same as", async ({
  page,
}) => {
  // Signing up names the Account "Op"; its one workspace is called the same.
  const solo = await seedPerson({ Op: booking });
  await signIn(page, solo);
  await goTo(page, "Sending");
  await expect(page.getByRole("heading", { name: "Sending", level: 1 })).toBeVisible();
  const ways = page.getByRole("list", { name: "Ways to send" });
  await expect(ways).toBeVisible();
  await expect(page.getByText(/Same as/)).toHaveCount(0);
  await expect(page.getByText(/Use the same as/)).toHaveCount(0);
  const livery = ways.getByRole("listitem").filter({ hasText: "Livery sends it" });
  await expect(livery).toHaveAttribute("aria-current", "true");
  await shots(page, "solo");

  // An app that sends is offered with developer details on, and asked about first.
  const app = ways.getByRole("listitem").filter({ hasText: /Your (app|developers) send/ });
  await expect(app).toHaveCount(0);
  await showDeveloperDetails(page);
  await click(page, app.getByRole("button", { name: /^Use this/ }));
  await click(page, page.getByRole("button", { name: "Yes, my app sends them" }));
  await expect(app).toHaveAttribute("aria-current", "true");
  await expect(page.getByText(/Same as/)).toHaveCount(0);
});

test("with Livery's sending not switched on, Sending and Getting started say so", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  // This Livery's operator hasn't switched built-in sending on (production until it is).
  await page.route("**/v1/sending", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ response, json: { ...body, builtinSending: "off" } });
  });
  await signIn(page, owner);
  const step = page.getByRole("listitem", { name: /^Connect your email provider/ });
  await expect(step).toContainText("Sending from Livery isn't switched on yet.");
  await expect(step).not.toContainText("(optional)");
  await expect(page.getByRole("main")).not.toContainText("Livery sends for you already");
  await shot(page, "off-getting-started");

  await goTo(page, "Sending");
  const same = page.getByRole("group", { name: /^Same as / });
  await expect(same).toContainText("Sending from Livery isn't switched on yet");
  await expect(same).not.toContainText("Livery sends your emails for you.");
  await click(page, same.getByRole("button", { name: "Change" }));
  const livery = page
    .getByRole("list", { name: "Ways to send" })
    .getByRole("listitem")
    .filter({ hasText: "Livery sends it" });
  await expect(livery.getByRole("note")).toContainText(
    "Sending from Livery isn't switched on yet, so emails sent this way don't go out. Connect your own email provider to send them for now.",
  );
  await shots(page, "off-sending");
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("Send, for someone whose email isn't confirmed, asks them to confirm it, then sends", async ({
  page,
  context,
}) => {
  const { owner } = await publishedAcme({ proven: false });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await expect(async () => {
    await click(page, page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("dialog", { name: /^Send “/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  const guest = `guest-${randomUUID().slice(0, 8)}@example.com`;
  await dialog.getByLabel("Who to send to", { exact: true }).fill(guest);
  await click(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await expect(dialog).toContainText("Nothing was sent.");
  await expect(dialog).toContainText(
    `Confirm your email first: Livery sends only for people who have confirmed theirs. Open the link we emailed to ${owner.email}, in this browser.`,
  );
  await shots(page, "send-confirm");
  expect(await mailTo(guest)).toEqual([]);

  await click(page, dialog.getByRole("button", { name: "Send the link again" }));
  await expect(dialog.getByRole("status")).toContainText(`We sent a new link to ${owner.email}`);
  const other = await context.newPage();
  await other.goto(await linkIn(owner.email, "Confirm your email"));
  await other.close();
  await page.bringToFront();

  // Confirmed: Send works again, without a reload.
  const sendIt = dialog.getByRole("button", { name: "Send to 1 person" });
  await expect(sendIt).toBeVisible({ timeout: 10_000 });
  await click(page, sendIt);
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
});

test("Test connection, for someone whose email isn't confirmed, asks them to confirm it", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking }, { proven: false });
  const workspaceId = owner.workspaces.Acme!;
  const connected = await asPerson(owner, workspaceId, "PUT", "/v1/sending/connection", {
    provider: "resend",
    apiKey: "re_test_1234",
  });
  expect(connected.status).toBe(200);
  await signIn(page, owner);
  await goTo(page, "Sending");
  const same = page.getByRole("group", { name: /^Same as / });
  await click(page, same.getByRole("button", { name: "Change" }));
  const card = page.getByRole("group", { name: "Resend connection" });
  await click(page, card.getByRole("button", { name: "Send me a test" }));
  await expect(card).toContainText(
    `Confirm your email to send yourself a test. Open the link we emailed to ${owner.email}, in this browser.`,
  );
  await expect(card.getByRole("button", { name: "Send the link again" })).toBeVisible();
  await expect(card.getByRole("alert")).toHaveCount(0);
  await shot(page, "connection-confirm");
});
