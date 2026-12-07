import type { AddressInfo } from "node:net";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { SMTPServer } from "smtp-server";
import {
  apiUrl,
  asPerson,
  joinAs,
  seedPerson,
  signIn,
  signInWithLink,
  type SeededPerson,
} from "./seed.ts";
import { goTo, mouseClick, openTemplateNamed, showDeveloperDetails } from "./ui.ts";

/**
 * Sending (docs/adr/0051, 0052): the Sent page with its Test inbox, and connecting a workspace's
 * own email provider from Settings → Sending. Nothing leaves this machine: built-in sending goes
 * to the e2e API's outbox, and the provider is an SMTP server the test runs. Driven with the
 * mouse, as a person would.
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

/** Where the screens go, for a person to look at (set LIVERY_E2E_SHOTS to keep them). */
const SHOTS = process.env.LIVERY_E2E_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

/** A real mouse click, once the target is scrolled into the window (the mouse can't reach past it). */
async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await mouseClick(page, target);
}

/** A person whose Acme has "Booking confirmed" published, from bookings@acme.example. */
async function publishedAcme(): Promise<{ owner: SeededPerson; workspaceId: string }> {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  for (const [field, value] of [
    ["senderName", "Acme Bookings"],
    ["senderAddress", "bookings@acme.example"],
  ]) {
    await asPerson(owner, workspaceId, "PUT", `/v1/theme/${field}`, { value });
  }
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  return { owner, workspaceId };
}

async function sendKey(owner: SeededPerson, workspaceId: string, mode: "live" | "test") {
  const made = await asPerson(owner, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    mode,
    name: `App (${mode})`,
  });
  return ((await made.json()) as { key: string }).key;
}

/** What an app does: `POST /v1/send` with its key. */
async function send(key: string, to: string, firstName: string) {
  return fetch(new URL("/v1/send", apiUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      email: "booking.confirmed",
      to,
      data: { firstName, reference: "B-1042" },
    }),
  });
}

test("the Sent page lists what the app sent and why one didn't go, and the Test inbox opens a test email", async ({
  page,
}) => {
  const { owner, workspaceId } = await publishedAcme();
  const live = await sendKey(owner, workspaceId, "live");
  const testKey = await sendKey(owner, workspaceId, "test");
  expect((await send(live, "ada@example.com", "Ada")).status).toBe(200);
  // Set to send through a provider with none connected: that one is refused, and says why.
  await asPerson(owner, workspaceId, "PATCH", "/v1/sending", { method: "provider" });
  expect((await send(live, "grace@example.com", "Grace")).status).toBe(409);
  await asPerson(owner, workspaceId, "PATCH", "/v1/sending", { method: null });
  expect((await send(testKey, "tester@example.com", "Tess")).status).toBe(200);

  await signIn(page, owner);
  await click(
    page,
    page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^Sent/ }),
  );
  await expect(page.getByRole("heading", { name: "Sent", level: 1 })).toBeVisible();
  const sent = page.getByRole("list", { name: "Sent emails" }).getByRole("listitem");
  await expect(sent).toHaveCount(2);
  // Newest first.
  await expect(sent.nth(0)).toContainText("grace@example.com");
  await expect(sent.nth(0)).toContainText("Not sent");
  await expect(sent.nth(0)).toContainText("none is connected");
  await expect(sent.nth(1)).toContainText("ada@example.com");
  await expect(sent.nth(1)).toContainText("Booking confirmed");
  await expect(sent.nth(1)).toContainText("Booking B-1042 is confirmed");
  await expect(sent.nth(1)).toContainText("Sent");
  // A real send keeps no copy of the email to open.
  await expect(sent.nth(1).getByRole("button")).toHaveCount(0);
  await shot(page, "sent");

  await click(
    page,
    page
      .getByRole("navigation", { name: "Sent or test" })
      .getByRole("link", { name: "From test keys" }),
  );
  const inbox = page.getByRole("list", { name: "From test keys" }).getByRole("listitem");
  await expect(inbox).toHaveCount(1);
  await expect(inbox.first()).toContainText("tester@example.com");
  await shot(page, "test-inbox");

  await click(page, inbox.first().getByRole("button", { name: /^Open Booking confirmed/ }));
  const opened = page.getByRole("dialog", { name: "Booking B-1042 is confirmed" });
  await expect(opened).toContainText("Sent with a test key, so it went to no one");
  await expect(opened.frameLocator("iframe").getByText("Hi Tess")).toBeVisible();
  await shot(page, "test-inbox-email");
  await click(page, opened.getByRole("button", { name: "Close" }));
  await expect(opened).toBeHidden();

  // On a phone-width window the rows stack.
  await page.setViewportSize({ width: 390, height: 844 });
  await click(
    page,
    page.getByRole("navigation", { name: "Sent or test" }).getByRole("link", { name: "Sent" }),
  );
  await expect(page.getByRole("list", { name: "Sent emails" }).getByRole("listitem")).toHaveCount(
    2,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "sent-phone");
});

test("an empty Sent page says what Sent is, and sends a test from it", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await goTo(page, "Sent");
  const main = page.getByRole("main");
  await expect(main.getByText("Nothing sent in the last 30 days")).toBeVisible();
  await expect(main).toContainText("Every email this workspace sends shows here.");
  // Making a key for an app is for developers: with developer details on, a link under the action.
  await expect(main.getByRole("link", { name: "Make a key for your app" })).toHaveCount(0);
  await expect(main).not.toContainText("your app");
  await shot(page, "sent-empty");
  await showDeveloperDetails(page);
  await expect(main.getByRole("link", { name: "Make a key for your app" })).toBeVisible();
  await showDeveloperDetails(page, false);

  await click(page, main.getByRole("button", { name: "Send a test" }));
  const dialog = page.getByRole("dialog", { name: "Send a test" });
  await expect(dialog).toBeVisible();
  await click(page, dialog.getByRole("button", { name: "Send test" }));
  await expect(dialog.getByRole("status")).toContainText(owner.email);
});

/** An SMTP server on this machine that takes STARTTLS and one login, and keeps what it got. */
async function startSmtp() {
  const received: { to: string[]; raw: string }[] = [];
  const server = new SMTPServer({
    logger: false,
    onAuth(auth, _session, callback) {
      if (auth.username === "acme" && auth.password === "smtp-pass-4242") {
        callback(null, { user: auth.username });
      } else {
        callback(new Error("Invalid username or password"));
      }
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("end", () => {
        received.push({
          to: session.envelope.rcptTo.map((r) => r.address),
          raw: Buffer.concat(chunks).toString(),
        });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.server.address() as AddressInfo;
  return { port, received, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("a Manager connects their own SMTP server, sends themselves a test, and uses it", async ({
  page,
}) => {
  const smtp = await startSmtp();
  try {
    const { owner, workspaceId } = await publishedAcme();
    await signIn(page, owner);
    await goTo(page, "Sending");
    await expect(page.getByRole("heading", { name: "Sending", level: 1 })).toBeVisible();
    const same = page.getByRole("group", { name: /^Same as / });
    await expect(same).toContainText("Livery sends your emails for you.");
    await shot(page, "sending-empty");

    // The provider's form opens inside its own card.
    await click(page, same.getByRole("button", { name: "Change" }));
    const provider = page
      .getByRole("list", { name: "Ways to send" })
      .getByRole("listitem")
      .filter({ hasText: "Your email provider" });
    await click(page, provider.getByRole("button", { name: "Connect your email provider" }));
    const form = provider.getByRole("form", { name: "Connect your email provider" });
    await click(page, form.getByText("SMTP server", { exact: true }));
    await form.getByRole("textbox", { name: "Server", exact: true }).fill("127.0.0.1");
    await form.getByLabel("Port", { exact: true }).fill(String(smtp.port));
    await form.getByLabel("Username", { exact: true }).fill("acme");
    await form.getByLabel("Password", { exact: true }).fill("smtp-pass-4242");
    await click(page, form.getByText("Advanced"));
    await expect(form.getByLabel("Secure connection")).toHaveValue("starttls");
    await shot(page, "sending-form");
    await click(page, form.getByRole("button", { name: "Connect" }));

    const card = provider.getByRole("group", { name: "SMTP server connection" });
    await expect(card).toContainText("Connected, but not in use yet");
    await expect(card).toContainText("password ending 4242");
    // The password itself is never shown again.
    await expect(page.getByText("smtp-pass-4242")).toHaveCount(0);

    await click(page, card.getByRole("button", { name: "Send me a test" }));
    await expect(card.getByRole("status")).toContainText(`Sent to ${owner.email}`);
    expect(smtp.received.at(-1)?.to).toEqual([owner.email]);

    await click(page, provider.getByRole("button", { name: /^Send through SMTP server/ }));
    await expect(provider).toHaveAttribute("aria-current", "true");
    await expect(provider).toContainText("In use");
    await expect(page.getByText("This workspace's own choice.")).toBeVisible();
    await shot(page, "sending-connected");

    // The app's next email goes through it.
    const live = await sendKey(owner, workspaceId, "live");
    expect((await send(live, "ada@example.com", "Ada")).status).toBe(200);
    expect(smtp.received.at(-1)?.to).toEqual(["ada@example.com"]);
    expect(smtp.received.at(-1)?.raw).toContain("Booking B-1042 is confirmed");

    // Disconnecting goes back to Livery's own sending.
    await click(page, card.getByRole("button", { name: "More for SMTP server" }));
    await click(page, page.getByRole("menuitem", { name: /^Disconnect/ }));
    await expect(same).toContainText("Livery sends your emails for you.");
  } finally {
    await smtp.close();
  }
});

test("only Managers see Sending in Settings", async ({ page }) => {
  const owner = await seedPerson({ Acme: booking });
  const editor = await joinAs(owner, "Acme", "editor");
  await signInWithLink(page, editor.email);
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: /^Settings/ })
    .click();
  const tabs = page.getByRole("navigation", { name: "Settings", exact: true });
  await expect(tabs.getByRole("link", { name: "People" })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Sending" })).toHaveCount(0);
});

test("letting an app send is a developer's choice, asked about first; while it's on, Send says why it's off, and a manager finds the way back", async ({
  page,
}) => {
  const { owner } = await publishedAcme();
  await signIn(page, owner);
  await goTo(page, "Sending");
  await click(page, page.getByRole("button", { name: "Change" }));
  const ways = page.getByRole("list", { name: "Ways to send" });
  const app = ways.getByRole("listitem").filter({ hasText: /Your (app|developers) send/ });
  const livery = ways.getByRole("listitem").filter({ hasText: "Livery sends it" });
  // A manager is offered the two ways they can set up themselves.
  await expect(ways.getByRole("listitem")).toHaveCount(2);
  await expect(app).toHaveCount(0);

  // With developer details on, the third is there, and choosing it asks first.
  await showDeveloperDetails(page);
  await expect(ways.getByRole("listitem")).toHaveCount(3);
  await click(page, app.getByRole("button", { name: /^Use this/ }));
  const confirm = page.getByRole("dialog", { name: "Let your app send the emails?" });
  await expect(confirm).toContainText("Send on each email turns off");
  await shot(page, "a-app-sends-confirm");
  await click(page, confirm.getByRole("button", { name: "Cancel" }));
  await expect(confirm).toBeHidden();
  await expect(livery).toHaveAttribute("aria-current", "true");
  await click(page, app.getByRole("button", { name: /^Use this/ }));
  await click(page, confirm.getByRole("button", { name: "Yes, my app sends them" }));
  await expect(app).toHaveAttribute("aria-current", "true");

  // Developer details off again: the card stays while it's in use, with the way back.
  await showDeveloperDetails(page, false);
  await expect(app).toContainText("Your developers send it");
  await expect(app).toContainText("In use");
  await expect(app).toContainText("To send from Livery again");
  await shot(page, "a-app-sends-in-use");
  await page.setViewportSize({ width: 390, height: 800 });
  await shot(page, "a-app-sends-in-use-390");
  await page.setViewportSize({ width: 1280, height: 800 });

  // On the email, Send can't be pressed, and says why.
  await openTemplateNamed(page, "booking.confirmed");
  const sendButton = page.getByRole("button", { name: "Send", exact: true });
  await expect(sendButton).toBeDisabled();
  await click(page, page.getByRole("button", { name: "About Send" }));
  await expect(
    page.getByRole("tooltip").filter({
      hasText: "Send is off: your developers' code sends this workspace's emails, not Livery.",
    }),
  ).toBeVisible();
  await shot(page, "a-send-off");
  await click(page, page.getByRole("button", { name: "About Send" }));

  // Back to Livery sending, and Send works again.
  await goTo(page, "Sending");
  await click(page, livery.getByRole("button", { name: /^Use this/ }));
  await expect(livery).toHaveAttribute("aria-current", "true");
  await expect(app).toHaveCount(0);
  await openTemplateNamed(page, "booking.confirmed");
  await expect(sendButton).toBeEnabled();
});
