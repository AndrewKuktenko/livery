import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  apiUrl,
  asPerson,
  joinAs,
  mailTo,
  seedPerson,
  signIn,
  signInWithLink,
  type Mail,
  type SeededPerson,
} from "./seed.ts";
import { mouseClick, openFromHeader, seeWhatChanged } from "./ui.ts";

/**
 * A platform's Account (#82): one sending domain for every workspace (docs/adr/0078), sections
 * saved in a common email and Locked in each workspace (docs/adr/0079), a common email's Send
 * test, and a building's first edit to it, which asks first, and its way back. Driven with the
 * mouse. SES is in memory (`POST /dev/sending-domains/verify` stands in for it finding the
 * records), and emails go to the dev outbox.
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

const welcome = {
  template: "welcome",
  schema: { type: "object", properties: {} },
  sample: {},
  slots: { subject: "Welcome" },
};

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string, full = true): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });
}

test.use({ viewport: { width: 1280, height: 860 } });

async function accountOf(owner: SeededPerson): Promise<string> {
  const listed = await asPerson(owner, "", "GET", "/v1/accounts");
  const { accounts } = (await listed.json()) as { accounts: { accountId: string }[] };
  return accounts[0]!.accountId;
}

/** What an app does: `POST /v1/send` with a send key; answers the email the outbox got. */
async function sendBooking(owner: SeededPerson, workspaceId: string, to: string): Promise<Mail> {
  const made = await asPerson(owner, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    mode: "live",
    name: `App ${randomUUID().slice(0, 4)}`,
  });
  const { key } = (await made.json()) as { key: string };
  const sent = await fetch(new URL("/v1/send", apiUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ email: "booking.confirmed", to, data: { firstName: "Ada" } }),
  });
  expect(sent.status).toBe(200);
  const response = await fetch(`${apiUrl}/dev/outbox`);
  const { mail } = (await response.json()) as { mail: Mail[] };
  return mail.findLast((m) => m.to === to)!;
}

test("an Owner verifies the account's domain once, and every workspace sends from it", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": booking, "Harbor Lodge": booking });
  const accountId = await accountOf(owner);
  for (const workspaceId of Object.values(owner.workspaces)) {
    await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Riverside" });
    await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  }
  const domain = `riverside-${randomUUID().slice(0, 6)}.example`;

  // Account › Sending, while Livery sends: the way to the account's own domain.
  await signIn(page, owner);
  await page.goto(`/a/${accountId}/sending`);
  const card = page.getByRole("region", { name: /Your own domain/ });
  await expect(card).toContainText("Each workspace's emails come from Livery's address for it");
  await expect(
    card.getByRole("button", { name: "About Your own domain" }),
  ).toHaveAccessibleDescription(/every workspace's emails come from your own address/);
  await shot(page, "account-sending");
  await mouseClick(page, card.getByRole("link", { name: "Use your own domain" }));
  await expect(page.getByRole("heading", { name: "Send from your own domain" })).toBeVisible();
  await page.getByLabel("Send your emails from").fill(`hello@${domain}`);
  await mouseClick(page, page.getByRole("button", { name: "Use this address" }));

  // The same copy-paste records as a workspace's own domain.
  await expect(page.getByRole("status").getByText(`Waiting for ${domain}'s records`)).toBeVisible();
  const records = page.getByRole("list", { name: "DNS records" });
  await expect(records.getByRole("listitem")).toHaveCount(6);
  await shot(page, "account-domain-records");

  // SES finds them; the page notices by itself.
  const verified = await fetch(`${apiUrl}/dev/sending-domains/verify?domain=${domain}`, {
    method: "POST",
  });
  expect(verified.ok).toBe(true);
  await expect(page.getByText(`${domain} is verified`)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("status")).toContainText("Only your plan's daily limit applies now");
  await shot(page, "account-domain-verified");
  // At a phone's width nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "account-domain-narrow");
  await page.setViewportSize({ width: 1280, height: 860 });

  // Each workspace sends from it.
  for (const workspaceId of Object.values(owner.workspaces)) {
    const mail = await sendBooking(owner, workspaceId, `guest-${randomUUID().slice(0, 6)}@x.test`);
    expect(mail.from).toContain(`<hello@${domain}>`);
  }
  // A workspace's Sending page says where its emails come from.
  await page.goto(`/w/${owner.workspaces["Harbor Lodge"]!}/sending`);
  await expect(page.getByRole("region", { name: /Your own domain/ })).toContainText(
    `hello@${domain}, your account's domain`,
  );
  await shot(page, "workspace-sending-account-domain");
});

/** The designer's body, as a list of its blocks. */
function body(page: Page): Locator {
  return page
    .getByRole("region", { name: "Email designer" })
    .getByRole("list", { name: "Email", exact: true });
}

function properties(page: Page): Locator {
  return page.getByRole("region", { name: "Properties" });
}

function bar(page: Page): Locator {
  return page.getByRole("region", { name: "From Op" });
}

/** "Saved", in the top bar, as a workspace's email shows it. */
async function saved(page: Page): Promise<void> {
  await expect(page.getByRole("banner").getByText("Saved", { exact: true })).toBeVisible();
}

/** The Welcome template's footer block, on the canvas. */
const FOOTER = /^Text "You're getting this email/;

/** A common Booking confirmed from the Welcome template, published to every workspace. */
async function publishedCommon(owner: SeededPerson, accountId: string): Promise<string> {
  const made = await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates`, {
    name: "Booking confirmed",
    starter: "welcome",
  });
  const { id } = (await made.json()) as { id: string };
  await asPerson(owner, "", "POST", `/v1/accounts/${accountId}/common-templates/${id}/publish`);
  return id;
}

/** The Admin's Publish of the common email, confirmed: its review lists what changes. */
async function publishCommon(page: Page, changes: RegExp): Promise<void> {
  await saved(page);
  const publish = page.getByRole("main").getByRole("button", { name: "Publish" });
  await expect(publish).toBeEnabled();
  await publish.scrollIntoViewIfNeeded();
  await mouseClick(page, publish);
  const dialog = page.getByRole("dialog", { name: /^Publish to / });
  // The changes in one line, with the list behind "See what changed".
  await expect(dialog.getByRole("region", { name: "What changes" })).toHaveCount(0);
  await seeWhatChanged(dialog.getByRole("region", { name: "What goes out" }));
  await expect(dialog.getByRole("region", { name: "What changes" })).toContainText(changes);
  await shot(page, "common-publish-changes", false);
  // Ready to send? checks first, and the dialog settles once it has.
  await expect(dialog.getByRole("region", { name: "Ready to send?" })).not.toContainText(
    "Checking",
    {
      timeout: 15_000,
    },
  );
  await expect(dialog.getByRole("button", { name: "Publish" })).toBeEnabled();
  await mouseClick(page, dialog.getByRole("button", { name: "Publish" }));
  await expect(dialog).toBeHidden();
  await mouseClick(page, page.getByRole("button", { name: "Dismiss" }));
}

/** Opens Booking confirmed from a workspace's Emails, aiming again if the list moved. */
async function openEmail(page: Page): Promise<void> {
  await openFromHeader(
    page,
    page.getByRole("main").getByRole("link", { name: /Booking confirmed/ }),
    bar(page),
  );
}

test("an Admin saves a section in a common email, synced, and workspaces get it locked", async ({
  page,
  browser,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);
  const id = await publishedCommon(owner, accountId);

  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  // The same layout as a workspace's email: the strip, Desktop / Mobile / Inbox, Saved on top.
  await expect(page.getByRole("region", { name: "Subject and preview text" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Inbox", exact: true })).toBeVisible();
  await saved(page);

  // The footer, saved as a section kept in sync.
  const footer = body(page).getByRole("button", { name: FOOTER });
  await footer.scrollIntoViewIfNeeded();
  await mouseClick(page, footer);
  await mouseClick(page, properties(page).getByRole("button", { name: /^Save .* as a section$/ }));
  const save = page.getByRole("dialog", { name: "Save as section" });
  await save.getByLabel("Name", { exact: true }).fill("Legal footer");
  await mouseClick(page, save.getByRole("switch", { name: "Keep in sync" }));
  await mouseClick(page, save.getByRole("button", { name: "Save section" }));
  await expect(save).toBeHidden();
  const synced = body(page).getByRole("button", { name: 'Section "Legal footer"', exact: true });
  await expect(synced).toContainText("Synced · used in 1 email");
  await shot(page, "account-section-synced", false);
  // Synced, it reaches the workspaces locked: the Publish's review says so.
  await publishCommon(page, /Locked/);

  // Harbor Lodge's Manager gets it as the account's, locked.
  const theirs = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await signInWithLink(theirs, manager.email);
  await openEmail(theirs);
  await expect(bar(theirs)).toContainText("One block has a lock");
  await expect(body(theirs).getByRole("img", { name: "Locked by Op" })).toHaveCount(1);
  const theirFooter = body(theirs).getByRole("button", { name: FOOTER });
  await theirFooter.scrollIntoViewIfNeeded();
  await mouseClick(theirs, theirFooter);
  await expect(properties(theirs)).toContainText("Locked by Op");
  await shot(theirs, "account-section-in-workspace", false);
  await theirs.close();

  // The section's own page, from the synced block.
  await mouseClick(page, synced);
  // Only this email holds it: its page opens without asking first.
  await mouseClick(page, properties(page).getByRole("button", { name: "Edit section" }));
  await expect(page.getByRole("heading", { level: 1, name: "Legal footer" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Used in Booking confirmed");
  await shot(page, "account-section-page");
});

/** The subject field of an email page. */
function subject(page: Page): Locator {
  return page.getByRole("textbox", { name: "Subject", exact: true });
}

test("Add a field on a common email asks first too: discarding adds nothing", async ({ page }) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);
  await publishedCommon(owner, accountId);
  const harbor = owner.workspaces["Harbor Lodge"]!;
  /** The email in Harbor Lodge: its details, and whether it's still the Account's. */
  const stored = async () => {
    const listed = await asPerson(owner, harbor, "GET", "/v1/templates");
    const { templates } = (await listed.json()) as {
      templates: {
        name?: string;
        schema: { properties?: Record<string, unknown> };
        common?: { mode: string } | null;
      }[];
    };
    const email = templates.find((one) => one.common)!;
    return { details: Object.keys(email.schema.properties ?? {}), mode: email.common!.mode };
  };
  const before = await stored();
  expect(before.mode).toBe("common");

  await signInWithLink(page, manager.email);
  await openEmail(page);
  await expect(bar(page)).toContainText("Using Op's email");
  const prompt = page.getByRole("dialog", { name: "Make this your own version?" });
  const form = page.getByRole("form", { name: "New field" });
  /** Insert a field → Add a field… → a Booking date, from the subject. */
  const addDetail = async () => {
    await mouseClick(page, subject(page));
    await page.keyboard.press("End");
    const strip = page.getByRole("region", { name: "Subject and preview text" });
    const picker = strip.getByRole("button", { name: "Insert a field" }).first();
    await mouseClick(page, picker);
    const menu = page.getByRole("menu", { name: "Fields" });
    await mouseClick(page, menu.getByRole("menuitem", { name: "Add a field…" }));
    await expect(form.getByLabel("Name", { exact: true })).toBeFocused();
    await page.keyboard.type("Booking date");
    await page.keyboard.press("Tab");
    await page.keyboard.type("12 May");
    await page.keyboard.press("Enter");
  };

  // Asked before anything is written: the email is still the Account's, with no new detail.
  await addDetail();
  await expect(prompt).toBeVisible();
  expect(await stored()).toEqual(before);
  await mouseClick(page, prompt.getByRole("button", { name: "Discard my change" }));
  await expect(prompt).toBeHidden();
  await expect(bar(page)).toContainText("Using Op's email");
  await expect(subject(page)).toHaveText("Welcome aboard!");
  await page.reload();
  await expect(bar(page)).toContainText("Using Op's email");
  expect(await stored()).toEqual(before);

  // Again, made theirs: the detail is added and put in the subject.
  await addDetail();
  await mouseClick(page, prompt.getByRole("button", { name: "Make it my version" }));
  await expect(bar(page)).toContainText("Your version");
  await expect(subject(page).locator("[data-liquid]")).toHaveText("12 May");
  await saved(page);
  await expect.poll(stored).toEqual({ details: [...before.details, "bookingDate"], mode: "own" });
});

test("a workspace's first edit to a common email asks first; Cancel puts it back", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);
  await publishedCommon(owner, accountId);

  await signInWithLink(page, manager.email);
  await openEmail(page);
  await expect(bar(page)).toContainText("Using Op's email");
  await expect(subject(page)).toHaveText("Welcome aboard!");

  // A first change: asked in a dialog over the page, wherever it's scrolled to, before anything
  // is saved.
  await mouseClick(page, subject(page));
  await page.keyboard.press("End");
  await page.keyboard.type(" Today");
  const prompt = page.getByRole("dialog", { name: "Make this your own version?" });
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText("Op's later updates won't replace it");
  // The header says what it waits for, never "Saving…".
  const header = page.getByRole("banner");
  await expect(header.getByText("Waiting for your answer")).toBeVisible();
  await expect(page.getByText("Saving…")).toHaveCount(0);
  await shot(page, "first-edit-asks", false);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(prompt.getByRole("button", { name: "Make it my version" })).toBeVisible();
  await shot(page, "first-edit-asks-390", false);
  await page.setViewportSize({ width: 1280, height: 860 });
  // Leaving without an answer: the browser's Back stays here with the question, and closing or
  // reloading the tab asks first.
  const here = page.url();
  await page.goBack();
  await expect(prompt).toBeVisible();
  expect(page.url()).toBe(here);
  const asked = page.waitForEvent("dialog");
  void page.reload().catch(() => undefined);
  const leaving = await asked;
  expect(leaving.type()).toBe("beforeunload");
  await leaving.dismiss();
  await expect(prompt).toBeVisible();
  // Escape doesn't answer for them.
  await page.keyboard.press("Escape");
  await expect(prompt).toBeVisible();

  // Discard: the change goes, and it still uses Op's email.
  await mouseClick(page, prompt.getByRole("button", { name: "Discard my change" }));
  await expect(prompt).toBeHidden();
  await expect(header.getByText("Saved", { exact: true })).toBeVisible();
  await expect(subject(page)).toHaveText("Welcome aboard!");
  await expect(bar(page)).toContainText("Using Op's email");
  await page.reload();
  await expect(subject(page)).toHaveText("Welcome aboard!");
  await expect(bar(page)).toContainText("Using Op's email");

  // Again, and this time it's made theirs.
  await mouseClick(page, subject(page));
  await page.keyboard.press("End");
  await page.keyboard.type(" Today");
  await mouseClick(page, prompt.getByRole("button", { name: "Make it my version" }));
  await expect(bar(page)).toContainText("Your version");
  await saved(page);
  await page.reload();
  await expect(subject(page)).toHaveText("Welcome aboard! Today");
  // At a phone's width the banner's rows line up beside its mark.
  await page.setViewportSize({ width: 390, height: 844 });
  const mark = await bar(page).locator("span[aria-hidden]").first().boundingBox();
  const words = await bar(page).getByText("Your version", { exact: true }).boundingBox();
  const lock = await bar(page).getByRole("button", { name: "Go back to Op's email" }).boundingBox();
  expect(words!.x).toBeGreaterThan(mark!.x + mark!.width);
  expect(Math.abs(lock!.x - words!.x)).toBeLessThan(2);
  await shot(page, "your-version-narrow", false);
  await page.setViewportSize({ width: 1280, height: 860 });
  // The badge on Emails says it plainly.
  await page.goto(`/w/${owner.workspaces["Harbor Lodge"]!}`);
  await expect(page.getByRole("main").getByText("Your version", { exact: true })).toBeVisible();
});

test("Go back to the account's email is there for a Manager, update waiting or not", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const harbor = owner.workspaces["Harbor Lodge"]!;
  const manager = await joinAs(owner, "Harbor Lodge", "manager");
  const accountId = await accountOf(owner);
  const id = await publishedCommon(owner, accountId);
  // Harbor Lodge made its own version; then the Admin updated theirs.
  await asPerson(owner, harbor, "PUT", "/v1/templates/booking_confirmed/slots/subject/en-US", {
    value: "Harbor's own",
  });
  const base = `/v1/accounts/${accountId}/common-templates/${id}`;
  await asPerson(owner, "", "PUT", `${base}/texts/subject`, { value: "See you soon" });
  await asPerson(owner, "", "POST", `${base}/publish`);

  await signInWithLink(page, manager.email);
  await openEmail(page);
  await expect(bar(page)).toContainText("Updated by Op");
  const back = bar(page).getByRole("button", { name: "Go back to Op's email" });
  await expect(back).toBeVisible();
  await shot(page, "go-back-with-update", false);
  // The page settles (its designer and previews load) before the mouse aims.
  await page.waitForLoadState("networkidle");
  await mouseClick(page, back);
  const confirm = page.getByRole("dialog", { name: "Use their version?" });
  await mouseClick(page, confirm.getByRole("button", { name: "Use theirs" }));
  await expect(bar(page)).toContainText("Using Op's email");
  await expect(subject(page)).toHaveText("See you soon");
});

test("a common email's Send test goes to the Admin, as the workspace they choose sends it", async ({
  page,
}) => {
  const owner = await seedPerson({ "Maple Court": welcome, "Harbor Lodge": welcome });
  const accountId = await accountOf(owner);
  const id = await publishedCommon(owner, accountId);

  await signIn(page, owner);
  await page.goto(`/a/${accountId}/emails/${id}`);
  await mouseClick(page, page.getByRole("main").getByRole("button", { name: "Send test" }));
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog).toContainText(`It goes to you, at ${owner.email}`);
  await dialog.getByLabel("Show it as", { exact: true }).selectOption({ label: "Harbor Lodge" });
  await mouseClick(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(
    `Sent to ${owner.email}, as Harbor Lodge would send it`,
  );
  await shot(page, "common-send-test", false);
  const mail = (await mailTo(owner.email)).findLast((m) => m.subject.startsWith("[Test]"));
  expect(mail?.subject).toBe("[Test] Welcome aboard!");
  await mouseClick(page, dialog.getByRole("button", { name: "Done" }));
  // At a phone's width: the strip and the header fit, nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("main").getByRole("button", { name: "Send test" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "common-email-narrow", false);
  await page.setViewportSize({ width: 1280, height: 860 });
  // The preview shows Harbor Lodge now.
  await expect(page.getByLabel("Shown with the logo, colours and fields of")).toHaveValue(
    owner.workspaces["Harbor Lodge"]!,
  );
});
