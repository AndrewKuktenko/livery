import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiUrl, asPerson, seedPerson, signIn, type Mail, type SeededPerson } from "./seed.ts";
import { goTo, mouseClick } from "./ui.ts";

/**
 * Sending from your own domain (docs/adr/0059): a Manager names the address, copies the DNS
 * records, and the page notices by itself when they're found; from then on Livery's emails come
 * from that address. SES is in memory in the e2e API (`POST /dev/sending-domains/verify` stands
 * in for it finding the records) and built-in sending goes to its outbox. Driven with the mouse.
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

test.use({
  viewport: { width: 1280, height: 800 },
  permissions: ["clipboard-read", "clipboard-write"],
});

async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await mouseClick(page, target);
}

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

/** What an app does: `POST /v1/send` with a send key. */
async function sendBooking(owner: SeededPerson, workspaceId: string, to: string) {
  const made = await asPerson(owner, workspaceId, "POST", "/v1/keys", {
    kind: "send",
    mode: "live",
    name: `App ${randomUUID().slice(0, 4)}`,
  });
  const { key } = (await made.json()) as { key: string };
  const sent = await fetch(new URL("/v1/send", apiUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      email: "booking.confirmed",
      to,
      data: { firstName: "Ada", reference: "B-7" },
    }),
  });
  expect(sent.status).toBe(200);
  const response = await fetch(`${apiUrl}/dev/outbox`);
  const { mail } = (await response.json()) as { mail: Mail[] };
  return mail.findLast((m) => m.to === to)!;
}

test("a Manager sets up their own domain, copies its records, and the page sees it verified", async ({
  page,
}) => {
  const { owner, workspaceId } = await publishedAcme();
  const domain = `acme-${randomUUID().slice(0, 6)}.example`;
  // Until then, Livery's own address.
  expect((await sendBooking(owner, workspaceId, "first@example.com")).from).toMatch(
    /@mail\.livery\.local>$/,
  );

  await signIn(page, owner);
  await goTo(page, "Sending");
  const card = page.getByRole("region", { name: "Your own domain" });
  await expect(card).toContainText("Emails Livery sends come from");
  await shot(page, "sending-with-domain-card");
  await click(page, card.getByRole("link", { name: "Use your own domain" }));

  await expect(
    page.getByRole("heading", { name: "Send from your own domain", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("Up to 100 emails a day can come from this address")).toBeVisible();
  await shot(page, "domain-start");
  const form = page.getByRole("form", { name: "Use your own domain" });
  await click(page, form.getByLabel("Send your emails from"));
  await page.keyboard.type(`bookings@${domain}`);
  await click(page, form.getByRole("button", { name: "Use this address" }));

  const status = page.getByRole("region", { name: `${domain} status` });
  await expect(status).toContainText(`Waiting for ${domain}'s records`);
  const records = page.getByRole("list", { name: "DNS records" }).getByRole("listitem");
  await expect(records).toHaveCount(6);
  await expect(records.nth(0)).toContainText("CNAME");
  await expect(records.nth(0)).toContainText("._domainkey");
  await expect(records.nth(3)).toContainText("MX");
  await expect(records.nth(3)).toContainText("Priority 10");
  await expect(records.nth(5)).toContainText("Optional");
  // What DNS is sits behind the "i" beside the heading; the steps to follow stay on the page.
  await expect(page.getByRole("button", { name: "About DNS records" })).toHaveAccessibleDescription(
    /DNS is your domain's public address book/,
  );
  await expect(page.getByText("Open your domain's DNS settings")).toBeVisible();
  await shot(page, "domain-waiting");

  // Each name and value copies with one click.
  await click(page, records.nth(3).getByRole("button", { name: "Copy record 4's name" }));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("livery");
  await expect(records.nth(3).getByRole("button", { name: "Copied" })).toBeVisible();
  await click(page, records.nth(4).getByRole("button", { name: "Copy record 5's value" }));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "v=spf1 include:amazonses.com ~all",
  );
  await click(page, records.nth(0).getByRole("button", { name: "Copy record 1's value" }));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /^[0-9a-f]+\.dkim\.amazonses\.com$/,
  );

  // SES finds the records; the page notices without a click.
  const verified = await fetch(`${apiUrl}/dev/sending-domains/verify?domain=${domain}`, {
    method: "POST",
  });
  expect(verified.status).toBe(200);
  await expect(status).toContainText(`${domain} is verified`, { timeout: 20_000 });
  await expect(status).toContainText(`Your emails now come from bookings@${domain}`);
  await expect(page.getByRole("button", { name: "About DNS records" })).toHaveCount(0);
  await shot(page, "domain-verified");

  expect((await sendBooking(owner, workspaceId, "second@example.com")).from).toBe(
    `"Acme Bookings" <bookings@${domain}>`,
  );

  // The Sending page says so too.
  await click(page, page.getByRole("link", { name: "← Sending" }));
  await expect(card).toContainText(`Emails come from bookings@${domain}`);
  await expect(card).toContainText("Verified");

  // Stopping, from the ⋯ menu, goes back to Livery's address.
  await click(page, card.getByRole("link", { name: "Manage" }));
  await click(page, status.getByRole("button", { name: `More for ${domain}` }));
  await click(page, page.getByRole("menuitem", { name: /^Stop using this domain/ }));
  await expect(page.getByRole("form", { name: "Use your own domain" })).toBeVisible();
  expect((await sendBooking(owner, workspaceId, "third@example.com")).from).toMatch(
    /@mail\.livery\.local>$/,
  );
});

test("on a phone-width window the records stack and nothing scrolls sideways", async ({ page }) => {
  const { owner, workspaceId } = await publishedAcme();
  const domain = `phone-${randomUUID().slice(0, 6)}.example`;
  await asPerson(owner, workspaceId, "PUT", "/v1/sending/domain", {
    fromAddress: `hello@${domain}`,
  });
  await signIn(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/w/${workspaceId}/sending/domain`);

  const records = page.getByRole("list", { name: "DNS records" }).getByRole("listitem");
  await expect(records).toHaveCount(6);
  await click(page, records.nth(1).getByRole("button", { name: "Copy record 2's name" }));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\._domainkey$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, "domain-phone");
});

test("the own-domain form takes a domain alone, says what's wrong in its own words, and its records can be emailed on", async ({
  page,
}) => {
  const { owner } = await publishedAcme();
  const domain = `acme-${randomUUID().slice(0, 6)}.example`;
  await signIn(page, owner);
  await goTo(page, "Sending");
  const card = page.getByRole("region", { name: "Your own domain" });
  await click(page, card.getByRole("link", { name: "Use your own domain" }));
  const form = page.getByRole("form", { name: "Use your own domain" });
  const field = form.getByLabel("Send your emails from");

  // Nothing typed, then something that's neither: the page says so itself, not the browser.
  await click(page, form.getByRole("button", { name: "Use this address" }));
  await expect(form.getByRole("alert")).toContainText("Type your domain");
  await click(page, field);
  await page.keyboard.type("not a domain");
  await click(page, form.getByRole("button", { name: "Use this address" }));
  await expect(form.getByRole("alert")).toContainText(
    "That doesn't look like a domain or an email address",
  );
  expect(await field.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(true);
  await shot(page, "a-domain-bad");

  // A domain alone: the form says which address that makes, before anything is set up.
  await field.fill("");
  await page.keyboard.type(domain);
  await expect(form).toContainText(`Your emails will come from hello@${domain}`);
  await expect(form.getByRole("alert")).toHaveCount(0);
  await shot(page, "a-domain-alone");
  await click(page, form.getByRole("button", { name: "Use this address" }));
  await expect(page.getByRole("region", { name: `${domain} status` })).toContainText(
    `Waiting for ${domain}'s records`,
  );

  // The records, in an email to whoever runs the website.
  const send = page.getByRole("link", {
    name: "Email these instructions to whoever runs your website",
  });
  const href = (await send.getAttribute("href"))!;
  expect(href.startsWith("mailto:?subject=")).toBe(true);
  const body = new URL(href).searchParams.get("body")!;
  expect(body).toContain(`Please add these records to ${domain}`);
  expect(body).toContain(`sent from hello@${domain}`);
  expect(body).toContain("._domainkey");
  expect(body).toContain("Type: MX");
  expect(body).toContain("Priority: 10");
  expect(body.match(/^\d+\. Type: /gm)).toHaveLength(6);
  await shot(page, "a-domain-records");

  // On a phone, no record's name is cut in the middle of a word, and nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const name = page
    .getByRole("list", { name: "DNS records" })
    .getByRole("listitem")
    .first()
    .locator("code")
    .first();
  expect(await name.evaluate((code) => getComputedStyle(code).wordBreak)).not.toBe("break-all");
  await shot(page, "a-domain-records-390");
});
