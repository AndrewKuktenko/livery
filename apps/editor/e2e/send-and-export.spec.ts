import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { asPerson, joinAs, mailTo, seedPerson, signIn, signInWithLink } from "./seed.ts";
import {
  mouseClick,
  openEmailMenu,
  openTemplateNamed,
  pickLanguage,
  showDeveloperDetails,
} from "./ui.ts";

/**
 * Send and Download a copy (Export HTML, for developers) on an email's page (spec #50): a person pastes a few people from a
 * spreadsheet, checks who gets what, and sends; each one is in Sent. Under ⋯, Download a copy
 * downloads or copies the email with its details left for another tool to fill in, or with the
 * examples. Nothing leaves this machine: built-in sending goes to the e2e API's outbox. Driven
 * with the mouse, as a person would.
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

async function shot(page: Page, name: string, target?: Locator): Promise<void> {
  if (!SHOTS) return;
  if (target) await target.screenshot({ path: `${SHOTS}/${name}.png` });
  else await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test.use({ viewport: { width: 1280, height: 800 } });

async function click(page: Page, target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await mouseClick(page, target);
}

/** Opens Send from the email's header, aiming again if the header moved under the mouse. */
async function openSend(page: Page): Promise<void> {
  await expect(async () => {
    await click(page, page.getByRole("button", { name: "Send", exact: true }));
    await expect(page.getByRole("dialog", { name: /^Send “/ })).toBeVisible({ timeout: 1000 });
  }).toPass();
}

/** A person whose Acme has "Booking confirmed" published. */
async function publishedAcme() {
  const owner = await seedPerson({ Acme: booking });
  const workspaceId = owner.workspaces.Acme!;
  await asPerson(owner, workspaceId, "PUT", "/v1/theme/senderName", { value: "Acme Bookings" });
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  return { owner, workspaceId };
}

const stamp = Date.now().toString(36);
const people = ["ada", "grace", "alan"].map((name) => `${name}-${stamp}@example.com`);

test("Send: paste 3 people from a spreadsheet, check who gets what, send, and find them in Sent", async ({
  page,
}) => {
  const { owner } = await publishedAcme();
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await shot(page, "email-page");

  await openSend(page);
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();

  // Pasted from a spreadsheet: a first row naming the columns, in any order, one of them unknown.
  await dialog
    .getByLabel("Who to send to", { exact: true })
    .fill(
      [
        "Reference,Email,First name,Phone",
        `B-1001,${people[0]},Ada,555`,
        `B-1002,${people[1]},Grace,556`,
        `B-1003,"Alan Turing <${people[2]}>",Alan,557`,
        "B-1004,not-an-address,Nobody,558",
      ].join("\n"),
    );
  const table = dialog.getByRole("table", { name: "Who gets what" });
  await expect(table.getByRole("columnheader")).toHaveText(["Email", "First name", "Reference"]);
  const rows = table.getByRole("row");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1)).toContainText(people[0]!);
  await expect(rows.nth(1)).toContainText("Ada");
  await expect(rows.nth(1)).toContainText("B-1001");
  await expect(rows.nth(3)).toContainText(people[2]!);
  await expect(rows.nth(4)).toContainText("Not an email address");
  await expect(dialog).toContainText("Not fields of this email, so left out: Phone.");
  await expect(dialog).toContainText("1 is left out");
  await shot(page, "send-check", dialog);

  await click(page, dialog.getByRole("button", { name: "Send to 3 people" }));
  await expect(dialog.getByRole("status")).toContainText("Sent to 3 people.");
  const results = dialog.getByRole("list", { name: "Results" }).getByRole("listitem");
  await expect(results).toHaveCount(3);
  for (const result of await results.all()) await expect(result).toContainText("Sent");
  await shot(page, "send-results", dialog);

  // Each person got their own details.
  const grace = await mailTo(people[1]!);
  expect(grace.map((mail) => mail.subject)).toEqual(["Booking B-1002 is confirmed"]);
  expect(grace[0]?.text).toContain("Hi Grace");

  await click(page, dialog.getByRole("link", { name: "See them in Sent" }));
  await expect(page.getByRole("heading", { name: "Sent", level: 1 })).toBeVisible();
  const sent = page.getByRole("list", { name: "Sent emails" }).getByRole("listitem");
  await expect(sent).toHaveCount(3);
  for (const address of people) await expect(sent.filter({ hasText: address })).toHaveCount(1);
});

test("Send says to publish first, typed addresses alone work, and over 50 can't be sent", async ({
  page,
}) => {
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");

  await openSend(page);
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  await expect(dialog).toContainText("Publish this email first");
  await expect(dialog.getByLabel("Who to send to", { exact: true })).toHaveCount(0);
  await click(page, dialog.getByRole("button", { name: "Cancel" }));
  await expect(dialog).toBeHidden();

  await asPerson(owner, owner.workspaces.Acme!, "POST", "/v1/publish", {});
  await page.reload();
  await openSend(page);
  const field = dialog.getByLabel("Who to send to", { exact: true });
  await field.fill("one@example.com, two@example.com\nthree@example.com");
  const rows = dialog.getByRole("table", { name: "Who gets what" }).getByRole("row");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2)).toContainText("two@example.com");
  await expect(dialog).toContainText("left blank in that person's email");
  await expect(dialog.getByRole("button", { name: "Send to 3 people" })).toBeEnabled();
  // On a phone-width window, the table scrolls inside the dialog and the buttons stay in reach.
  await page.setViewportSize({ width: 390, height: 760 });
  await expect(dialog.getByRole("button", { name: "Send to 3 people" })).toBeInViewport();
  await shot(page, "send-narrow");
  await page.setViewportSize({ width: 1280, height: 800 });

  await field.fill(
    Array.from({ length: 51 }, (_, i) => `guest${String(i)}@example.com`).join("\n"),
  );
  await expect(dialog.getByRole("alert")).toContainText("up to 50 people at a time");
  await expect(dialog.getByRole("button", { name: "Send to 51 people" })).toBeDisabled();
});

test("Send lists everyone typed, however they're separated, and says why anyone is left out", async ({
  page,
}) => {
  const { owner } = await publishedAcme();
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await openSend(page);
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  // Nobody typed yet: Send says why it can't be pressed.
  await expect(dialog.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await expect(dialog).toContainText("Add at least one email address to send.");

  // Two on a line, then a line of three with other separators, a stray word, and a person with
  // their details: nobody vanishes.
  await dialog
    .getByLabel("Who to send to", { exact: true })
    .fill(
      [
        "one@example.com, two@example.com",
        "three@example.com; four@example.com five@example.com",
        "not-an-address",
        "six@example.com, Ada, B-9",
      ].join("\n"),
    );
  const rows = dialog.getByRole("table", { name: "Who gets what" }).getByRole("row");
  await expect(rows).toHaveCount(8);
  for (const [index, name] of ["one", "two", "three", "four", "five"].entries()) {
    await expect(rows.nth(index + 1)).toContainText(`${name}@example.com`);
  }
  await expect(rows.nth(6)).toContainText("not-an-address");
  await expect(rows.nth(6)).toContainText("Not an email address");
  await expect(rows.nth(7)).toContainText("six@example.com");
  await expect(rows.nth(7)).toContainText("Ada");
  await expect(rows.nth(7)).toContainText("B-9");
  await expect(dialog).toContainText("1 is left out");
  await expect(dialog.getByRole("button", { name: "Send to 6 people" })).toBeEnabled();
  await expect(dialog).not.toContainText("Add at least one email address to send.");
  await shot(page, "a-send-everyone-listed", dialog);
});

test("Download a copy downloads the email with its details left to fill in, or with the examples; developers read Export HTML", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const owner = await seedPerson({ Acme: booking });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");

  await openEmailMenu(page);
  // A manager's words: nothing says HTML.
  await expect(page.getByRole("menuitem", { name: /HTML/ })).toHaveCount(0);
  await click(page, page.getByRole("menuitem", { name: /^Download a copy/ }));
  const dialog = page.getByRole("dialog", { name: "Download a copy" });
  await expect(dialog).not.toContainText("HTML");
  const examples = dialog.getByRole("switch", { name: "Fill in example values" });
  await expect(examples).toHaveAttribute("aria-checked", "false");
  const frame = dialog.frameLocator("iframe");
  await expect(frame.locator("body")).toContainText("Hi {{ firstName }}");
  await shot(page, "export", dialog);

  const downloaded = page.waitForEvent("download");
  await click(page, dialog.getByRole("button", { name: "Download" }));
  const file = await downloaded;
  expect(file.suggestedFilename()).toBe("Booking confirmed.html");
  const html = await readFile(await file.path(), "utf8");
  expect(html).toContain("Hi {{ firstName }}");
  expect(html).toMatch(/^<!doctype html>/i);

  await click(page, examples);
  await expect(examples).toHaveAttribute("aria-checked", "true");
  await expect(frame.locator("body")).toContainText("Hi Ada");
  await click(page, dialog.getByRole("button", { name: "Copy", exact: true }));
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Hi Ada");
  expect(copied).not.toContain("{{ firstName }}");

  // With developer details on, it's Export HTML.
  await click(page, dialog.getByRole("button", { name: "Close" }));
  await showDeveloperDetails(page);
  await openEmailMenu(page);
  await click(page, page.getByRole("menuitem", { name: /^Export HTML/ }));
  await expect(page.getByRole("dialog", { name: "Export HTML" })).toContainText("of HTML.");
});

test("a Viewer has no Send, and their ⋯ offers only what they can look at", async ({ page }) => {
  const { owner } = await publishedAcme();
  const viewer = await joinAs(owner, "Acme", "viewer");
  await signInWithLink(page, viewer.email);
  await openTemplateNamed(page, "booking.confirmed");

  await expect(page.getByRole("button", { name: "Send test" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
  await openEmailMenu(page);
  await expect(page.getByRole("menuitem")).toHaveText([
    /^Fields/,
    /^See what changed/,
    /^History/,
    /^Download a copy/,
  ]);
});

test("Send asks which language only where the email has more than one, and sends in the one chosen", async ({
  page,
}) => {
  const { owner, workspaceId } = await publishedAcme();
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  await openSend(page);
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  // One language: nothing to choose, and no word of one.
  await expect(dialog.getByLabel("Language", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await asPerson(owner, workspaceId, "PUT", "/v1/templates/booking.confirmed/slots/subject/fr", {
    value: "Réservation {{ reference }} confirmée",
  });
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  await page.reload();
  await openSend(page);
  const language = dialog.getByLabel("Language", { exact: true });
  // It starts on the language the email is open in.
  await expect(language).toHaveValue("en-US");
  await language.selectOption({ label: "French" });
  const to = `french-${stamp}@example.com`;
  await dialog.getByLabel("Who to send to", { exact: true }).fill(`Reference,Email\nB-7,${to}`);
  await click(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
  expect((await mailTo(to)).map((mail) => mail.subject)).toEqual(["Réservation B-7 confirmée"]);
});

test("Send doesn't let a language be chosen while its text isn't published, and says so", async ({
  page,
}) => {
  const { owner, workspaceId } = await publishedAcme();
  // French is written, but only as a draft: what's live has English alone.
  await asPerson(owner, workspaceId, "PUT", "/v1/templates/booking.confirmed/slots/subject/fr", {
    value: "Réservation {{ reference }} confirmée",
  });
  await signIn(page, owner);
  await openTemplateNamed(page, "booking.confirmed");
  // Open in French, where Send would otherwise start.
  await pickLanguage(page, "French");
  await openSend(page);
  const dialog = page.getByRole("dialog", { name: "Send “Booking confirmed”" });
  const language = dialog.getByLabel("Language", { exact: true });
  // It goes out in English, and French can't be chosen: its option says what it waits for.
  await expect(language).toHaveValue("en-US");
  const french = language.getByRole("option", { name: /^French/ });
  await expect(french).toBeDisabled();
  await expect(french).toHaveText("French (not published yet)");
  const to = `draft-french-${stamp}@example.com`;
  await dialog.getByLabel("Who to send to", { exact: true }).fill(`Reference,Email\nB-8,${to}`);
  await click(page, dialog.getByRole("button", { name: "Send to 1 person" }));
  await expect(dialog.getByRole("status")).toContainText("Sent to 1 person.");
  expect((await mailTo(to)).map((mail) => mail.subject)).toEqual(["Booking B-8 is confirmed"]);
  await click(page, dialog.getByRole("button", { name: "Done" }));

  // Published, French is there to choose, and Send starts on it.
  await asPerson(owner, workspaceId, "POST", "/v1/publish", {});
  await page.reload();
  await openSend(page);
  await expect(language).toHaveValue("fr");
  await expect(french).toBeEnabled();
  await expect(french).toHaveText("French");
});
